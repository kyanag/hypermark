using System.Text.Json;
using HyperMark.Models;

namespace HyperMark.Storage;

/// <summary>
/// 存储同步服务
/// 定时将 SQLite 数据同步到 LocalStorage 作为备份
/// 支持手动从 LocalStorage 恢复到 SQLite
/// </summary>
public class StorageSyncService : IDisposable
{
    private readonly SQLiteStorage _sqliteStorage;
    private readonly LocalStorage _localStorage;
    private readonly int _intervalMinutes;
    private readonly FileLogger? _logger;
    private Timer? _timer;
    private bool _disposed;

    private static readonly JsonSerializerOptions JsonOptions = HyperMarkJsonContext.Instance.Options;

    public StorageSyncService(SQLiteStorage sqliteStorage, LocalStorage localStorage, int intervalMinutes = 5, FileLogger? logger = null)
    {
        _sqliteStorage = sqliteStorage;
        _localStorage = localStorage;
        _intervalMinutes = Math.Max(1, intervalMinutes);
        _logger = logger;
    }

    /// <summary>
    /// 启动定时同步
    /// </summary>
    public void Start()
    {
        _logger?.LogError($"存储同步服务已启动，间隔 {_intervalMinutes} 分钟");
        _timer = new Timer(async _ => await SyncToLocalStorageSafe(), null,
            TimeSpan.FromMinutes(_intervalMinutes),
            TimeSpan.FromMinutes(_intervalMinutes));
    }

    /// <summary>
    /// 停止定时同步
    /// </summary>
    public void Stop()
    {
        _timer?.Dispose();
        _timer = null;
    }

    private async Task SyncToLocalStorageSafe()
    {
        try
        {
            await SyncToLocalStorage();
        }
        catch (Exception ex)
        {
            _logger?.LogError("同步到 LocalStorage 失败", ex);
        }
    }

    /// <summary>
    /// 自动迁移标记文件路径
    /// 存在该文件表示已做过一次 LocalStorage → SQLite 迁移，
    /// 避免用户主动清空数据后重启时又被文件备份“恢复”回来
    /// </summary>
    private string MigrationMarkerPath =>
        Path.Combine(Path.GetDirectoryName(_sqliteStorage.DbPath)!, ".sqlite-migrated");

    /// <summary>
    /// 启动时调用：SQLite 为空且文件备份中有数据时，自动从 LocalStorage 恢复
    /// 用于从旧版（纯文件存储）切换到 SQLite 后的一次性迁移
    /// </summary>
    /// <returns>是否执行了恢复</returns>
    public bool RestoreIfEmpty()
    {
        var marker = MigrationMarkerPath;
        if (File.Exists(marker)) return false;

        try
        {
            if (!_sqliteStorage.IsEmpty())
            {
                // 已有数据，无需迁移；写入标记后不再检查
                File.WriteAllText(marker, DateTime.Now.ToString("O"));
                return false;
            }

            if (!HasLocalData()) return false;

            _logger?.LogError("检测到 SQLite 为空，从 LocalStorage 自动恢复数据...");
            var count = RestoreFromLocalStorage().GetAwaiter().GetResult();
            File.WriteAllText(marker, DateTime.Now.ToString("O"));
            _logger?.LogError($"自动恢复完成，共导入 {count} 条记录");
            return true;
        }
        catch (Exception ex)
        {
            _logger?.LogError("自动恢复数据失败", ex);
            return false;
        }
    }

    /// <summary>
    /// 文件备份中是否存在实际数据（LocalStorage 构造时会写入内置标签，故不计入）
    /// </summary>
    private bool HasLocalData()
    {
        try
        {
            return _localStorage.Sites().Count > 0
                || _localStorage.GetLinks().Count > 0
                || _localStorage.GetCategories().Count > 0;
        }
        catch (Exception ex)
        {
            _logger?.LogError("读取 LocalStorage 数据失败，跳过自动恢复", ex);
            return false;
        }
    }

    /// <summary>
    /// 将 SQLite 数据同步到 LocalStorage（备份）
    /// </summary>
    public async Task SyncToLocalStorage()
    {
        await Task.Run(() =>
        {
            _logger?.LogError("开始同步 SQLite → LocalStorage...");

            // 同步站点
            var sites = _sqliteStorage.Sites();
            foreach (var site in sites)
            {
                _localStorage.AddSite(site);
            }

            // 同步分类
            var categories = _sqliteStorage.GetCategories();
            var existingCategories = _localStorage.GetCategories();
            foreach (var cat in categories)
            {
                if (!existingCategories.Any(c => c.Name == cat.Name))
                    _localStorage.AddCategory(cat);
                else
                    _localStorage.MoveCategory(cat.Name, cat.ParentId);
            }

            // 同步标签
            var tags = _sqliteStorage.GetTags();
            var existingTags = _localStorage.GetTags();
            foreach (var tag in tags)
            {
                var existing = existingTags.FirstOrDefault(t => t.Id == tag.Id);
                if (existing == null)
                {
                    var newTag = new Tag
                    {
                        Name = tag.Name,
                        Title = tag.Title,
                        CreatedAt = tag.CreatedAt
                    };
                    _localStorage.AddTag(newTag);
                }
                else
                {
                    if (existing.Name != tag.Name)
                        _localStorage.UpdateTagName(existing.Id, tag.Name);
                    if (existing.Title != tag.Title)
                        _localStorage.UpdateTagTitle(existing.Id, tag.Title);
                }
            }

            // 同步链接
            var links = _sqliteStorage.GetLinks();
            foreach (var link in links)
            {
                var existing = _localStorage.GetLinkByUrl(link.Url);
                if (existing == null)
                    _localStorage.AddLink(link);
            }

            // 同步域名 CNAME 映射
            var cnames = _sqliteStorage.GetAllDomainCnames();
            _localStorage.RemoveAllCnames();
            foreach (var (domain, cname) in cnames)
            {
                _localStorage.AddDomainCname(domain, cname);
            }

            _logger?.LogError("同步完成");
        });
    }

    /// <summary>
    /// 从 LocalStorage 恢复数据到 SQLite（手动触发）
    /// 清空 SQLite 现有数据后全量导入
    /// </summary>
    public async Task<int> RestoreFromLocalStorage()
    {
        return await Task.Run(() =>
        {
            _logger?.LogError("开始恢复 LocalStorage → SQLite...");
            var count = 0;

            // 清空 SQLite 现有数据
            ClearSQLiteData();

            // 恢复站点
            var sites = _localStorage.Sites();
            foreach (var site in sites)
            {
                if (_sqliteStorage.AddSite(site)) count++;
            }

            // 恢复分类
            var categories = _localStorage.GetCategories();
            foreach (var cat in categories)
            {
                _sqliteStorage.AddCategory(cat);
                count++;
            }

            // 恢复标签
            var tags = _localStorage.GetTags();
            foreach (var tag in tags)
            {
                var newTag = new Tag
                {
                    Name = tag.Name,
                    Title = tag.Title,
                    CreatedAt = tag.CreatedAt
                };
                _sqliteStorage.AddTag(newTag);
                count++;
            }

            // 恢复链接
            var links = _localStorage.GetLinks();
            foreach (var link in links)
            {
                if (_sqliteStorage.AddLink(link)) count++;
            }

            // 恢复域名 CNAME 映射
            var cnames = _localStorage.GetAllDomainCnames();
            foreach (var (domain, cname) in cnames)
            {
                _sqliteStorage.AddDomainCname(domain, cname);
                count++;
            }

            _logger?.LogError($"恢复完成，共导入 {count} 条记录");
            return count;
        });
    }

    /// <summary>
    /// 清空 SQLite 数据库中的所有数据
    /// </summary>
    private void ClearSQLiteData()
    {
        using var connection = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={_sqliteStorage.DbPath}");
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = @"
            DELETE FROM domain_cnames;
            DELETE FROM links;
            DELETE FROM tags;
            DELETE FROM categories;
            DELETE FROM sites;
            VACUUM;";
        cmd.ExecuteNonQuery();
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        Stop();
        GC.SuppressFinalize(this);
    }
}