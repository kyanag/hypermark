using System.Diagnostics;
using HyperMark;
using HyperMark.Config;
using HyperMark.Parsers;
using HyperMark.Storage;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

#if DEBUG
using Microsoft.OpenApi;
#endif

namespace HyperMark.Web;

public class WebHost
{
    public static WebApplication CreateApp(string[] args, string? httpUrl = null, SQLiteStorage? sqliteStorage = null)
    {
        AppConfig.EnsureInitialized();

        var config = AppConfig.Instance;
        httpUrl ??= config.Http;

        Environment.SetEnvironmentVariable("ASPNETCORE_URLS", httpUrl);

        var storage = sqliteStorage ?? new SQLiteStorage();
        var actionLogger = new ActionLogger(storage);
        var localStorage = new LocalStorage();
        var fileLogger = new FileLogger();
        var syncService = new StorageSyncService(storage, localStorage, config.SyncIntervalMinutes, fileLogger);

        // 首次切换到 SQLite 主存储时，SQLite 为空但文件备份中有数据，自动迁移，避免接口返回空数据
        if (syncService.RestoreIfEmpty())
        {
            Console.WriteLine("已从文件备份自动恢复数据到 SQLite");
        }

        // 获取应用程序基础目录
        var baseDir = AppContext.BaseDirectory;
        var webRootPath = ResolveWebRoot(baseDir);

        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            Args = args,
            WebRootPath = Directory.Exists(webRootPath) ? webRootPath : null
        });

#if DEBUG
        builder.Services.AddEndpointsApiExplorer();
        builder.Services.AddSwaggerGen(c =>
        {
            c.SwaggerDoc("v1", new OpenApiInfo { Title = "HyperMark API", Version = "v1" });
        });
#endif

        builder.Services.AddCors(options =>
        {
            options.AddDefaultPolicy(policy =>
            {
                policy.AllowAnyOrigin()
                      .AllowAnyMethod()
                      .AllowAnyHeader();
            });
        });

        // 作为常驻进程由进程管理器（如司命）托管时：只保留关键日志，避免刷满日志窗口
        builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning);
        builder.Logging.AddFilter("Microsoft.Hosting.Lifetime", LogLevel.Information);

        // 进程管理器通常只给 5 秒优雅退出窗口，保证在此之前完成停机
        builder.Services.Configure<HostOptions>(options =>
            options.ShutdownTimeout = TimeSpan.FromSeconds(4));
        builder.Services.ConfigureHttpJsonOptions(options =>
        {
            options.SerializerOptions.TypeInfoResolverChain.Insert(0, HyperMarkJsonContext.Default);
        });

        builder.Services.AddSingleton(actionLogger);
        builder.Services.AddSingleton<IStorage>(actionLogger);
        builder.Services.AddSingleton(syncService);
        builder.Services.AddSingleton(fileLogger);
        builder.Services.AddSingleton<Repository>(_ => new Repository(actionLogger));
        builder.Services.AddSingleton<UrlParser>(sp => new UrlParser(sp.GetRequiredService<Repository>()));
        builder.Services.AddSingleton<BackgroundLinkProcessor>(sp =>
        {
            var repo = sp.GetRequiredService<Repository>();
            var parser = sp.GetRequiredService<UrlParser>();
            var logger = sp.GetRequiredService<FileLogger>();
            return new BackgroundLinkProcessor(parser, repo, logger);
        });
        builder.Services.AddHostedService(sp => sp.GetRequiredService<BackgroundLinkProcessor>());

        var app = builder.Build();

        // 全局异常处理中间件
        app.Use(async (context, next) =>
        {
            try
            {
                await next();
            }
            catch (Exception ex)
            {
                fileLogger.LogError($"未处理的请求异常: {context.Request.Method} {context.Request.Path}", ex);
                throw; // 重新抛出让 ASP.NET Core 处理
            }
        });

        // 访问日志中间件
        app.Use(async (context, next) =>
        {
            var sw = Stopwatch.StartNew();
            try
            {
                await next();
            }
            finally
            {
                sw.Stop();
                // 只记录 API 请求，忽略静态文件
                if (context.Request.Path.StartsWithSegments("/api"))
                {
                    fileLogger.LogAccess(
                        context.Request.Method,
                        context.Request.Path.ToString(),
                        context.Response.StatusCode,
                        sw.ElapsedMilliseconds);
                }
            }
        });

        // API Key 鉴权中间件（位于 CORS 之前）
        app.Use(async (context, next) =>
        {
            // 跳过 OPTIONS 预检请求，让 CORS 中间件处理
            if (context.Request.Method == "OPTIONS")
            {
                await next();
                return;
            }

            // 保护 /api 与管理端点 /admin，跳过健康检查和静态文件
            var path = context.Request.Path;
            if ((path.StartsWithSegments("/api") || path.StartsWithSegments("/admin")) &&
                !path.StartsWithSegments("/api/health"))
            {
                // 从 Header 或 Query 获取 API Key
                var apiKey = context.Request.Headers["X-Api-Key"].FirstOrDefault()
                          ?? context.Request.Query["api_key"].FirstOrDefault();

                if (string.IsNullOrEmpty(apiKey) || apiKey != config.ApiKey)
                {
                    context.Response.StatusCode = 401;
                    context.Response.ContentType = "application/json";
                    await context.Response.WriteAsync(
                        """{"error":"Unauthorized","message":"Invalid or missing API key"}""");
                    return;
                }
            }
            await next();
        });

        // 处理 Private Network Access（从 HTTPS 访问 HTTP localhost）
        app.Use(async (context, next) =>
        {
            // 先让 CORS 中间件处理
            await next();

            // 添加 Private Network Access 头
            if (context.Request.Headers.ContainsKey("Access-Control-Request-Private-Network"))
            {
                context.Response.Headers["Access-Control-Allow-Private-Network"] = "true";
            }
        });

        app.UseCors();
        app.UseHttpMethodOverride();
        app.UseDefaultFiles();
        // 静态资源强制协商缓存：每次加载都携带 ETag/Last-Modified 校验，未修改返回 304，
        // 修改后立即生效，避免浏览器继续使用缓存的旧 JS/CSS。
        app.UseStaticFiles(new StaticFileOptions
        {
            OnPrepareResponse = ctx =>
            {
                ctx.Context.Response.Headers.CacheControl = "no-cache";
            }
        });

#if DEBUG
        app.UseSwagger();
        app.UseSwaggerUI(c => c.SwaggerEndpoint("/swagger/v1/swagger.json", "HyperMark API v1"));
#endif

        // === 新端点（按 API 设计文档） ===
        app.MapHealthEndpoints();
        app.MapMarkEndpoints();
        app.MapSitesEndpoints();
        app.MapLinksEndpoints();
        app.MapParseEndpoints();
        app.MapCategoriesEndpoints();
        app.MapTagsEndpoints();
        app.MapDomainCnameEndpoints();
        app.MapAdminEndpoints();

        // 启动定时同步服务
        app.Lifetime.ApplicationStarted.Register(() => syncService.Start());
        app.Lifetime.ApplicationStopping.Register(() => syncService.Stop());

        return app;
    }

    /// <summary>
    /// 定位 wwwroot：
    /// - 发布目录：与 exe 同级
    /// - 开发/构建输出：优先当前目录，其次仓库中的 HyperMark.Web
    /// </summary>
    private static string ResolveWebRoot(string baseDir)
    {
        var published = Path.Combine(baseDir, "wwwroot");
        if (Directory.Exists(published))
        {
            return published;
        }

        var candidates = new[]
        {
            Path.Combine(Directory.GetCurrentDirectory(), "wwwroot"),
            Path.Combine(Directory.GetCurrentDirectory(), "HyperMark.Web", "wwwroot"),
            Path.Combine(baseDir, "..", "..", "..", "wwwroot")
        };

        return candidates.FirstOrDefault(Directory.Exists) ?? published;
    }
}

/// <summary>
/// CLI 入口：启动 HyperMark Web 后端
/// </summary>
public static class Program
{
    public static void Main(string[] args)
    {
        try
        {
            Console.OutputEncoding = System.Text.Encoding.UTF8;
        }
        catch
        {
            // 控制台不支持 UTF-8 时忽略
        }

        if (args.Any(a => a is "--help" or "-h"))
        {
            PrintUsage();
            return;
        }

        var httpUrl = GetOptionValue(args, "--url")
            ?? Environment.GetEnvironmentVariable("HYPERMARK_URL");
        var openBrowser = args.Any(a => a is "--open");

        AppConfig.EnsureInitialized();
        if (!string.IsNullOrWhiteSpace(httpUrl))
        {
            AppConfig.Instance.Http = httpUrl;
        }

        var hostArgs = FilterHostArgs(args);
        var url = AppConfig.Instance.Http;

        var app = WebHost.CreateApp(hostArgs, url);

        app.Lifetime.ApplicationStarted.Register(() =>
        {
            var apiKey = AppConfig.Instance.ApiKey;
            Console.WriteLine();
            Console.WriteLine("HyperMark 服务已启动");
            Console.WriteLine($"  URL:      {url}");
            Console.WriteLine($"  API Key:  {apiKey}");
            Console.WriteLine($"  Data:     {AppConfig.DataDir}");
            Console.WriteLine("  按 Ctrl+C 停止服务");
            Console.WriteLine();
            Console.WriteLine($"[HyperMark] url={url}");
            Console.WriteLine($"[HyperMark] apiKey={apiKey}");
            Console.WriteLine();

            if (openBrowser)
            {
                try
                {
                    Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"打开浏览器失败: {ex.Message}");
                }
            }
        });

        try
        {
            app.Run();
        }
        catch (IOException ex)
        {
            Console.Error.WriteLine($"HyperMark 启动失败，端口可能已被占用（{url}）: {ex.Message}");
            Environment.ExitCode = 1;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"HyperMark 启动失败: {ex.Message}");
            Environment.ExitCode = 1;
        }
    }

    private static string? GetOptionValue(string[] args, string name)
    {
        for (var i = 0; i < args.Length; i++)
        {
            if (args[i].StartsWith($"{name}=", StringComparison.OrdinalIgnoreCase))
            {
                return args[i][(name.Length + 1)..];
            }

            if (args[i].Equals(name, StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
            {
                return args[i + 1];
            }
        }

        return null;
    }

    private static string[] FilterHostArgs(string[] args)
    {
        var result = new List<string>();

        for (var i = 0; i < args.Length; i++)
        {
            if (args[i].StartsWith("--url=", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (args[i].Equals("--url", StringComparison.OrdinalIgnoreCase))
            {
                i++;
                continue;
            }

            if (args[i] is "--open")
            {
                continue;
            }

            result.Add(args[i]);
        }

        return result.ToArray();
    }

    private static void PrintUsage()
    {
        Console.WriteLine("""
            用法: HyperMark.Web [选项]

            选项:
              --url <地址>   监听地址，例如 http://localhost:5000（默认读取 ~/.hypermark/config.json）
              --open         启动后在默认浏览器中打开管理界面
              -h, --help     显示帮助

            环境变量:
              HYPERMARK_URL  监听地址，优先级低于 --url，高于配置文件
            """);
    }
}
