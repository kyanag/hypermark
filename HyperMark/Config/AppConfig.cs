using System.Text.Json;
using System.Text.Json.Serialization;

namespace HyperMark.Config;

/// <summary>
/// 应用配置，从 .hypermark/config.json 加载
/// </summary>
public class AppConfig
{
    /// <summary>
    /// HTTP 监听地址，默认 http://localhost:5000
    /// </summary>
    [JsonPropertyName("http")]
    public string Http { get; set; } = "http://localhost:5000";

    /// <summary>
    /// API 鉴权密钥，首次启动自动生成
    /// </summary>
    [JsonPropertyName("apiKey")]
    public string? ApiKey { get; set; }

    /// <summary>
    /// SQLite → LocalStorage 同步间隔（分钟），默认 5 分钟
    /// </summary>
    [JsonPropertyName("syncIntervalMinutes")]
    public int SyncIntervalMinutes { get; set; } = 5;

    private static AppConfig? _instance;

    /// <summary>
    /// 数据目录路径
    /// </summary>
    public static string DataDir => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
        ".hypermark"
    );

    /// <summary>
    /// 文件备份目录路径（LocalStorage）
    /// </summary>
    public static string BackupDir => Path.Combine(DataDir, "backup");

    /// <summary>
    /// 操作日志目录路径（ActionLogger）
    /// </summary>
    public static string ActionsDir => Path.Combine(DataDir, "actions");

    /// <summary>
    /// 获取配置单例（懒加载）
    /// </summary>
    public static AppConfig Instance => _instance ??= Load();

    /// <summary>
    /// 启动时初始化：检测并创建数据目录和默认配置文件
    /// </summary>
    public static void EnsureInitialized()
    {
        // 创建数据目录
        Directory.CreateDirectory(DataDir);

        // 迁移旧版平铺目录结构到 backup/ 与 actions/
        MigrateLegacyLayout();

        // 创建备份目录及子目录
        Directory.CreateDirectory(BackupDir);
        Directory.CreateDirectory(Path.Combine(BackupDir, "sites"));
        Directory.CreateDirectory(Path.Combine(BackupDir, "bookmarks"));

        // 创建操作日志目录
        Directory.CreateDirectory(ActionsDir);

        // 创建默认配置文件
        var configPath = Path.Combine(DataDir, "config.json");
        if (!File.Exists(configPath))
        {
            var defaultConfig = new AppConfig
            {
                ApiKey = GenerateApiKey()
            };
            var json = JsonSerializer.Serialize(defaultConfig, HyperMarkJsonContext.Instance.AppConfig);
            File.WriteAllText(configPath, json + Environment.NewLine);
        }
    }

    /// <summary>
    /// 将旧版位于 ~/.hypermark/ 根下的备份数据和操作日志迁移到独立子目录
    /// </summary>
    private static void MigrateLegacyLayout()
    {
        try
        {
            // 备份数据：sites/、bookmarks/、categories.json、tags.json、domain_cnames.json
            MoveLegacyDirectory(Path.Combine(DataDir, "sites"), Path.Combine(BackupDir, "sites"));
            MoveLegacyDirectory(Path.Combine(DataDir, "bookmarks"), Path.Combine(BackupDir, "bookmarks"));

            foreach (var file in new[] { "categories.json", "tags.json", "domain_cnames.json" })
            {
                MoveLegacyFile(Path.Combine(DataDir, file), Path.Combine(BackupDir, file));
            }

            // 操作日志：sites.actions、links.actions
            foreach (var file in new[] { "sites.actions", "links.actions" })
            {
                MoveLegacyFile(Path.Combine(DataDir, file), Path.Combine(ActionsDir, file));
            }
        }
        catch
        {
            // 迁移失败不阻塞启动
        }
    }

    private static void MoveLegacyDirectory(string oldPath, string newPath)
    {
        if (!Directory.Exists(oldPath) || Directory.Exists(newPath)) return;
        Directory.CreateDirectory(Path.GetDirectoryName(newPath)!);
        Directory.Move(oldPath, newPath);
    }

    private static void MoveLegacyFile(string oldPath, string newPath)
    {
        if (!File.Exists(oldPath) || File.Exists(newPath)) return;
        Directory.CreateDirectory(Path.GetDirectoryName(newPath)!);
        File.Move(oldPath, newPath);
    }

    /// <summary>
    /// 重新生成 API Key 并保存到配置文件
    /// </summary>
    /// <returns>新生成的 API Key</returns>
    public string RegenerateApiKey()
    {
        ApiKey = GenerateApiKey();
        Save();
        return ApiKey;
    }

    /// <summary>
    /// 保存当前配置到文件
    /// </summary>
    public void Save()
    {
        var configPath = Path.Combine(DataDir, "config.json");
        var json = JsonSerializer.Serialize(this, HyperMarkJsonContext.Instance.AppConfig);
        File.WriteAllText(configPath, json + Environment.NewLine);
    }

    /// <summary>
    /// 生成随机 API Key（32 位 hex 字符串）
    /// </summary>
    private static string GenerateApiKey()
    {
        var bytes = new byte[16];
        using var rng = System.Security.Cryptography.RandomNumberGenerator.Create();
        rng.GetBytes(bytes);
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }

    /// <summary>
    /// 从用户目录加载配置文件
    /// </summary>
    private static AppConfig Load()
    {
        var configPath = Path.Combine(DataDir, "config.json");

        if (File.Exists(configPath))
        {
            try
            {
                var json = File.ReadAllText(configPath);
                var config = JsonSerializer.Deserialize(json, HyperMarkJsonContext.Instance.AppConfig);
                if (config != null)
                {
                    return config;
                }
            }
            catch
            {
                // 配置文件格式错误时返回默认配置
            }
        }

        return new AppConfig();
    }
}
