using HyperMark.Models;
using HyperMark.Storage;

namespace HyperMark.Tests;

public class StorageSyncServiceTests
{
    [Fact]
    public void RestoreIfEmpty_SQLite为空且文件有数据时自动恢复()
    {
        var dir = Path.Combine(Path.GetTempPath(), "hypermark-sync-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try
        {
            var localStorage = new LocalStorage(dir);
            localStorage.AddSite(new Site
            {
                Name = "example",
                Title = "示例站点",
                Homepage = "https://example.com",
            });
            localStorage.AddLink(new Link
            {
                Url = "https://example.com/post/1",
                Title = "示例链接",
                CreatedAt = DateTime.Now,
            });
            localStorage.AddCategory(new Category { Name = "测试分类" });

            var sqlite = new SQLiteStorage(dir);
            Assert.True(sqlite.IsEmpty());

            var sync = new StorageSyncService(sqlite, localStorage);
            Assert.True(sync.RestoreIfEmpty());

            Assert.False(sqlite.IsEmpty());
            Assert.Single(sqlite.Sites());
            Assert.Single(sqlite.GetLinks());
            Assert.NotNull(sqlite.GetLinkByUrl("https://example.com/post/1"));
            Assert.NotNull(sqlite.GetCategory("测试分类"));

            // 已写入迁移标记，再次调用不会重复恢复
            Assert.False(sync.RestoreIfEmpty());
        }
        finally
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            TryDelete(dir);
        }
    }

    [Fact]
    public void RestoreIfEmpty_文件备份没有数据时不恢复()
    {
        var dir = Path.Combine(Path.GetTempPath(), "hypermark-sync-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try
        {
            var localStorage = new LocalStorage(dir);
            var sqlite = new SQLiteStorage(dir);

            var sync = new StorageSyncService(sqlite, localStorage);
            Assert.False(sync.RestoreIfEmpty());
            Assert.False(File.Exists(Path.Combine(dir, ".sqlite-migrated")));
        }
        finally
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            TryDelete(dir);
        }
    }

    private static void TryDelete(string dir)
    {
        try
        {
            Directory.Delete(dir, true);
        }
        catch
        {
            // 临时目录清理失败不影响测试结果
        }
    }
}
