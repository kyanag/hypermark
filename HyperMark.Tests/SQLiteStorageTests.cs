using HyperMark.Models;
using HyperMark.Storage;

namespace HyperMark.Tests;

/// <summary>
/// 回归测试：page_json 以 camelCase 序列化，
/// 数据库中的 JSON 路径（$.site / $.hyperId / $.std）必须与之一致
/// </summary>
public class SQLiteStorageTests
{
    [Fact]
    public void GetLinksBySite_按站点筛选链接()
    {
        var (storage, dir) = CreateStorage();
        try
        {
            storage.AddLink(CreateLink("https://www.javbus.com/star/1249"));
            storage.AddLink(CreateLink("https://www.javbus.com/star/1250"));
            storage.AddLink(CreateLink("https://example.com/post/1", site: "other"));

            var links = storage.GetLinksBySite("javbus");
            Assert.Equal(2, links.Count);
            Assert.All(links, l => Assert.Equal("javbus", l.Page?.Site));

            Assert.Single(storage.GetLinksBySite("other"));
            Assert.Empty(storage.GetLinksBySite("nosuchsite"));
        }
        finally
        {
            Cleanup(dir);
        }
    }

    [Fact]
    public void GetLinkByHyperId_能按HyperId找到链接()
    {
        var (storage, dir) = CreateStorage();
        try
        {
            storage.AddLink(CreateLink("https://www.javbus.com/star/1249"));

            var link = storage.GetLinkByHyperId("https://www.javbus.com/star/1249");
            Assert.NotNull(link);
            Assert.Equal("https://www.javbus.com/star/1249", link!.Url);
        }
        finally
        {
            Cleanup(dir);
        }
    }

    [Fact]
    public void DeleteSite_同时删除该站点下的链接()
    {
        var (storage, dir) = CreateStorage();
        try
        {
            storage.AddSite(new Site { Name = "javbus", Title = "JavBus", Homepage = "https://www.javbus.com" });
            storage.AddLink(CreateLink("https://www.javbus.com/star/1249"));
            storage.AddLink(CreateLink("https://example.com/post/1", site: "other"));

            Assert.True(storage.DeleteSite("javbus"));
            Assert.Null(storage.GetLinkByUrl("https://www.javbus.com/star/1249"));
            Assert.NotNull(storage.GetLinkByUrl("https://example.com/post/1"));
        }
        finally
        {
            Cleanup(dir);
        }
    }

    [Fact]
    public void UpdateSite_更新已存在站点()
    {
        var (storage, dir) = CreateStorage();
        try
        {
            storage.AddSite(new Site
            {
                Name = "javbus",
                Title = "JavBus",
                Homepage = "https://www.javbus.com",
                Domains = new List<string> { "www.javbus.com" },
            });

            var updated = new Site
            {
                Name = "javbus",
                Title = "JavBus 新标题",
                Homepage = "https://new.javbus.com",
                Domains = new List<string> { "www.javbus.com", "javbus.com" },
                Routes = new List<Route>
                {
                    new() { Name = "star", Title = "演员", Pattern = "/star/{id}", StdFormat = "https://www.javbus.com/star/{id}" }
                },
            };

            Assert.True(storage.UpdateSite(updated));
            var loaded = storage.GetSite("javbus");
            Assert.NotNull(loaded);
            Assert.Equal("JavBus 新标题", loaded!.Title);
            Assert.Equal("https://new.javbus.com", loaded.Homepage);
            Assert.Equal(2, loaded.Domains.Count);
            Assert.Single(loaded.Routes);

            Assert.False(storage.UpdateSite(new Site { Name = "nosuchsite", Title = "不存在" }));
        }
        finally
        {
            Cleanup(dir);
        }
    }

    private static (SQLiteStorage Storage, string Dir) CreateStorage()
    {
        var dir = Path.Combine(Path.GetTempPath(), "hypermark-sqlite-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        return (new SQLiteStorage(dir), dir);
    }

    private static Link CreateLink(string url, string site = "javbus") => new()
    {
        Url = url,
        Title = "测试链接",
        CreatedAt = DateTime.Now,
        Page = new Page
        {
            Original = url,
            Std = url,
            Site = site,
            Route = "star",
            HyperId = url,
        }
    };

    private static void Cleanup(string dir)
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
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
