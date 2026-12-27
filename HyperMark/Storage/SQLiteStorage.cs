using System.Text.Json;
using HyperMark.Models;
using HyperMark.Models.Runtime;
using Microsoft.Data.Sqlite;

namespace HyperMark.Storage;

/// <summary>
/// 基于 SQLite 的存储实现，替代 CacheStorage
/// 使用 SQLite 提供持久化存储和快速索引查询
/// </summary>
public class SQLiteStorage : IStorage
{
    private readonly string _dbPath;
    private readonly string _connectionString;

    private static readonly JsonSerializerOptions JsonOptions = HyperMarkJsonContext.Instance.Options;

    public SQLiteStorage(string? basePath = null)
    {
        basePath ??= Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".hypermark");
        Directory.CreateDirectory(basePath);
        _dbPath = Path.Combine(basePath, "data.db");
        _connectionString = $"Data Source={_dbPath}";

        InitializeDatabase();
    }

    /// <summary>
    /// 获取数据库文件路径
    /// </summary>
    public string DbPath => _dbPath;

    #region 数据库初始化

    private void InitializeDatabase()
    {
        using var connection = CreateConnection();
        connection.Open();

        using var cmd = connection.CreateCommand();
        cmd.CommandText = @"
            PRAGMA journal_mode=WAL;
            PRAGMA foreign_keys=ON;

            CREATE TABLE IF NOT EXISTS sites (
                name TEXT PRIMARY KEY,
                data TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS categories (
                name TEXT PRIMARY KEY,
                parent_id TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (parent_id) REFERENCES categories(name)
            );

            CREATE TABLE IF NOT EXISTS tags (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                title TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS links (
                url TEXT PRIMARY KEY,
                name TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT '',
                page_json TEXT,
                tags_json TEXT NOT NULL DEFAULT '[]',
                values_json TEXT
            );

            CREATE TABLE IF NOT EXISTS domain_cnames (
                domain TEXT PRIMARY KEY,
                cname TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_links_category ON links(category);

            -- page_json 使用 camelCase 序列化（见 HyperMarkJsonContext），JSON 路径必须与之一致。
            -- 旧索引使用错误的 PascalCase 路径，先删除再用正确路径重建。
            DROP INDEX IF EXISTS idx_links_page_hyperid;
            DROP INDEX IF EXISTS idx_links_page_site;
            CREATE INDEX IF NOT EXISTS idx_links_page_hyperid_camel ON links(json_extract(page_json, '$.hyperId'));
            CREATE INDEX IF NOT EXISTS idx_links_page_site_camel ON links(json_extract(page_json, '$.site'));
        ";
        cmd.ExecuteNonQuery();
    }

    private SqliteConnection CreateConnection()
    {
        return new SqliteConnection(_connectionString);
    }

    /// <summary>
    /// 数据库中是否没有任何业务数据
    /// </summary>
    public bool IsEmpty()
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = @"
            SELECT (SELECT COUNT(*) FROM sites)
                 + (SELECT COUNT(*) FROM links)
                 + (SELECT COUNT(*) FROM categories)
                 + (SELECT COUNT(*) FROM tags)
                 + (SELECT COUNT(*) FROM domain_cnames)";
        return (long)cmd.ExecuteScalar()! == 0;
    }

    #endregion

    #region 站点操作

    public bool ExistsSite(Site site)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT COUNT(*) FROM sites WHERE name = @name";
        cmd.Parameters.AddWithValue("@name", site.Name);
        return (long)cmd.ExecuteScalar()! > 0;
    }

    public bool AddSite(Site site)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "INSERT OR IGNORE INTO sites (name, data) VALUES (@name, @data)";
        cmd.Parameters.AddWithValue("@name", site.Name);
        cmd.Parameters.AddWithValue("@data", JsonSerializer.Serialize(site, HyperMarkJsonContext.Instance.Site));
        return cmd.ExecuteNonQuery() > 0;
    }

    public bool UpdateSite(Site site)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE sites SET data = @data WHERE name = @name";
        cmd.Parameters.AddWithValue("@name", site.Name);
        cmd.Parameters.AddWithValue("@data", JsonSerializer.Serialize(site, HyperMarkJsonContext.Instance.Site));
        return cmd.ExecuteNonQuery() > 0;
    }

    public MarkStatus IsMarked(string uri)
    {
        var parser = new Parsers.UrlParser(new Repository(this));
        var page = parser.Parse(uri);
        return CheckMarkStatus(page);
    }

    private MarkStatus CheckMarkStatus(Page page)
    {
        using var connection = CreateConnection();
        connection.Open();

        // 检查 Full 状态（完全匹配 HyperId）
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = @"
                SELECT COUNT(*) FROM links
                WHERE page_json IS NOT NULL
                AND json_extract(page_json, '$.site') = @site
                AND json_extract(page_json, '$.hyperId') = @hyperId";
            cmd.Parameters.AddWithValue("@site", page.Site);
            cmd.Parameters.AddWithValue("@hyperId", page.HyperId);
            if ((long)cmd.ExecuteScalar()! > 0)
                return MarkStatus.Full;
        }

        // 检查 Half 状态（匹配 Std URL）
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = @"
                SELECT COUNT(*) FROM links
                WHERE page_json IS NOT NULL
                AND json_extract(page_json, '$.site') = @site
                AND json_extract(page_json, '$.std') = @std";
            cmd.Parameters.AddWithValue("@site", page.Site);
            cmd.Parameters.AddWithValue("@std", page.Std);
            if ((long)cmd.ExecuteScalar()! > 0)
                return MarkStatus.Half;
        }

        return MarkStatus.No;
    }

    public List<Site> Sites()
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT data FROM sites";

        var sites = new List<Site>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            var json = reader.GetString(0);
            var site = JsonSerializer.Deserialize(json, HyperMarkJsonContext.Instance.Site);
            if (site != null && !string.IsNullOrEmpty(site.Name))
                sites.Add(site);
        }
        return sites;
    }

    public Site? GetSite(string siteName)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT data FROM sites WHERE name = @name";
        cmd.Parameters.AddWithValue("@name", siteName);

        var result = cmd.ExecuteScalar();
        if (result == null) return null;
        return JsonSerializer.Deserialize((string)result, HyperMarkJsonContext.Instance.Site);
    }

    public List<Link> GetLinksBySite(string siteName)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = @"
            SELECT url, name, title, created_at, category, page_json, tags_json, values_json
            FROM links
            WHERE json_extract(page_json, '$.site') = @site
            ORDER BY created_at DESC";
        cmd.Parameters.AddWithValue("@site", siteName);

        var links = new List<Link>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
            links.Add(ReadLink(reader));
        return links;
    }

    public bool DeleteSite(string siteName)
    {
        using var connection = CreateConnection();
        connection.Open();

        // 删除站点
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "DELETE FROM sites WHERE name = @name";
            cmd.Parameters.AddWithValue("@name", siteName);
            if (cmd.ExecuteNonQuery() == 0) return false;
        }

        // 删除该站点下所有链接
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "DELETE FROM links WHERE json_extract(page_json, '$.site') = @site";
            cmd.Parameters.AddWithValue("@site", siteName);
            cmd.ExecuteNonQuery();
        }

        return true;
    }

    #endregion

    #region 链接操作

    public Link? GetLinkByUrl(string url)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = @"
            SELECT url, name, title, created_at, category, page_json, tags_json, values_json
            FROM links WHERE url = @url";
        cmd.Parameters.AddWithValue("@url", url);

        using var reader = cmd.ExecuteReader();
        return reader.Read() ? ReadLink(reader) : null;
    }

    public Link? GetLinkByHyperId(string hyperId)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = @"
            SELECT url, name, title, created_at, category, page_json, tags_json, values_json
            FROM links
            WHERE json_extract(page_json, '$.hyperId') = @hyperId";
        cmd.Parameters.AddWithValue("@hyperId", hyperId);

        using var reader = cmd.ExecuteReader();
        return reader.Read() ? ReadLink(reader) : null;
    }

    public bool AddLink(Link link)
    {
        // 确保内置标签同步
        SyncBuiltInTags(link);

        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = @"
            INSERT OR IGNORE INTO links (url, name, title, created_at, category, page_json, tags_json, values_json)
            VALUES (@url, @name, @title, @createdAt, @category, @pageJson, @tagsJson, @valuesJson)";
        cmd.Parameters.AddWithValue("@url", link.Url);
        cmd.Parameters.AddWithValue("@name", link.Name);
        cmd.Parameters.AddWithValue("@title", link.Title);
        cmd.Parameters.AddWithValue("@createdAt", link.CreatedAt.ToString("O"));
        cmd.Parameters.AddWithValue("@category", link.Category);
        cmd.Parameters.AddWithValue("@pageJson", (object?)SerializeNullable(link.Page) ?? DBNull.Value);
        cmd.Parameters.AddWithValue("@tagsJson", JsonSerializer.Serialize(link.Tags, HyperMarkJsonContext.Instance.ListString));
        cmd.Parameters.AddWithValue("@valuesJson", (object?)SerializeNullable(link.Values) ?? DBNull.Value);
        return cmd.ExecuteNonQuery() > 0;
    }

    public bool UpdateLinkCategory(string url, string category)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE links SET category = @category WHERE url = @url";
        cmd.Parameters.AddWithValue("@url", url);
        cmd.Parameters.AddWithValue("@category", category);
        return cmd.ExecuteNonQuery() > 0;
    }

    public bool UpdateLinkTitle(string url, string title)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE links SET title = @title WHERE url = @url";
        cmd.Parameters.AddWithValue("@url", url);
        cmd.Parameters.AddWithValue("@title", title);
        return cmd.ExecuteNonQuery() > 0;
    }

    public bool UpdateLinkPage(string url, Page page)
    {
        // 获取现有链接以同步标签
        var link = GetLinkByUrl(url);
        if (link == null) return false;

        link.Page = page;
        SyncBuiltInTags(link);

        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE links SET page_json = @pageJson, tags_json = @tagsJson WHERE url = @url";
        cmd.Parameters.AddWithValue("@url", url);
        cmd.Parameters.AddWithValue("@pageJson", SerializeNullable(page) ?? (object)DBNull.Value);
        cmd.Parameters.AddWithValue("@tagsJson", JsonSerializer.Serialize(link.Tags, HyperMarkJsonContext.Instance.ListString));
        return cmd.ExecuteNonQuery() > 0;
    }

    public bool UpdateLinkTags(string url, List<string> tags)
    {
        var link = GetLinkByUrl(url);
        if (link == null) return false;

        link.Tags = tags;
        SyncBuiltInTags(link);

        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE links SET tags_json = @tagsJson WHERE url = @url";
        cmd.Parameters.AddWithValue("@url", url);
        cmd.Parameters.AddWithValue("@tagsJson", JsonSerializer.Serialize(link.Tags, HyperMarkJsonContext.Instance.ListString));
        return cmd.ExecuteNonQuery() > 0;
    }

    public bool UpdateLinkValues(string url, Dictionary<string, object>? values)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE links SET values_json = @valuesJson WHERE url = @url";
        cmd.Parameters.AddWithValue("@url", url);
        cmd.Parameters.AddWithValue("@valuesJson", (object?)SerializeNullable(values) ?? DBNull.Value);
        return cmd.ExecuteNonQuery() > 0;
    }

    public List<Link> GetLinks(string? category = null)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();

        if (string.IsNullOrEmpty(category))
        {
            cmd.CommandText = @"
                SELECT url, name, title, created_at, category, page_json, tags_json, values_json
                FROM links ORDER BY created_at DESC";
        }
        else
        {
            cmd.CommandText = @"
                SELECT url, name, title, created_at, category, page_json, tags_json, values_json
                FROM links WHERE category = @category ORDER BY created_at DESC";
            cmd.Parameters.AddWithValue("@category", category);
        }

        var links = new List<Link>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
            links.Add(ReadLink(reader));
        return links;
    }

    public bool DeleteLink(string url)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "DELETE FROM links WHERE url = @url";
        cmd.Parameters.AddWithValue("@url", url);
        return cmd.ExecuteNonQuery() > 0;
    }

    public bool DeleteLinkByHyperId(string hyperId)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "DELETE FROM links WHERE json_extract(page_json, '$.hyperId') = @hyperId";
        cmd.Parameters.AddWithValue("@hyperId", hyperId);
        return cmd.ExecuteNonQuery() > 0;
    }

    #endregion

    #region 分类操作

    public List<Category> GetCategories()
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT name, parent_id, created_at FROM categories";

        var categories = new List<Category>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            categories.Add(new Category
            {
                Name = reader.GetString(0),
                ParentId = reader.IsDBNull(1) ? null : reader.GetString(1),
                CreatedAt = DateTime.Parse(reader.GetString(2))
            });
        }
        return categories;
    }

    public Category? GetCategory(string name)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT name, parent_id, created_at FROM categories WHERE name = @name";
        cmd.Parameters.AddWithValue("@name", name);

        using var reader = cmd.ExecuteReader();
        if (!reader.Read()) return null;
        return new Category
        {
            Name = reader.GetString(0),
            ParentId = reader.IsDBNull(1) ? null : reader.GetString(1),
            CreatedAt = DateTime.Parse(reader.GetString(2))
        };
    }

    public string AddCategory(Category category)
    {
        category.CreatedAt = DateTime.Now;

        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "INSERT OR IGNORE INTO categories (name, parent_id, created_at) VALUES (@name, @parentId, @createdAt)";
        cmd.Parameters.AddWithValue("@name", category.Name);
        cmd.Parameters.AddWithValue("@parentId", (object?)category.ParentId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("@createdAt", category.CreatedAt.ToString("O"));
        cmd.ExecuteNonQuery();
        return category.Name;
    }

    public bool MoveCategory(string name, string? newParentName)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE categories SET parent_id = @parentId WHERE name = @name";
        cmd.Parameters.AddWithValue("@name", name);
        cmd.Parameters.AddWithValue("@parentId", (object?)newParentName ?? DBNull.Value);
        return cmd.ExecuteNonQuery() > 0;
    }

    public bool DeleteCategory(string name)
    {
        using var connection = CreateConnection();
        connection.Open();

        // 删除分类
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "DELETE FROM categories WHERE name = @name";
            cmd.Parameters.AddWithValue("@name", name);
            if (cmd.ExecuteNonQuery() == 0) return false;
        }

        // 将子分类的父分类设为 null
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "UPDATE categories SET parent_id = NULL WHERE parent_id = @name";
            cmd.Parameters.AddWithValue("@name", name);
            cmd.ExecuteNonQuery();
        }

        return true;
    }

    public bool UpdateCategoryName(string oldName, string newName)
    {
        using var connection = CreateConnection();
        connection.Open();

        // 检查新名称是否已存在
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "SELECT COUNT(*) FROM categories WHERE name = @newName";
            cmd.Parameters.AddWithValue("@newName", newName);
            if ((long)cmd.ExecuteScalar()! > 0) return false;
        }

        // 更新分类名称
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "UPDATE categories SET name = @newName WHERE name = @oldName";
            cmd.Parameters.AddWithValue("@oldName", oldName);
            cmd.Parameters.AddWithValue("@newName", newName);
            if (cmd.ExecuteNonQuery() == 0) return false;
        }

        // 更新子分类的父分类引用
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "UPDATE categories SET parent_id = @newName WHERE parent_id = @oldName";
            cmd.Parameters.AddWithValue("@oldName", oldName);
            cmd.Parameters.AddWithValue("@newName", newName);
            cmd.ExecuteNonQuery();
        }

        // 更新所有链接的分类字段
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "UPDATE links SET category = @newName WHERE category = @oldName";
            cmd.Parameters.AddWithValue("@oldName", oldName);
            cmd.Parameters.AddWithValue("@newName", newName);
            cmd.ExecuteNonQuery();
        }

        return true;
    }

    #endregion

    #region 标签操作

    public List<Tag> GetTags()
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT id, name, title, created_at FROM tags";

        var tags = new List<Tag>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            tags.Add(new Tag
            {
                Id = reader.GetInt32(0),
                Name = reader.GetString(1),
                Title = reader.GetString(2),
                CreatedAt = DateTime.Parse(reader.GetString(3))
            });
        }
        return tags;
    }

    public Tag? GetTag(int id)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT id, name, title, created_at FROM tags WHERE id = @id";
        cmd.Parameters.AddWithValue("@id", id);

        using var reader = cmd.ExecuteReader();
        if (!reader.Read()) return null;
        return new Tag
        {
            Id = reader.GetInt32(0),
            Name = reader.GetString(1),
            Title = reader.GetString(2),
            CreatedAt = DateTime.Parse(reader.GetString(3))
        };
    }

    public Tag? GetTagByName(string name)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT id, name, title, created_at FROM tags WHERE name = @name";
        cmd.Parameters.AddWithValue("@name", name);

        using var reader = cmd.ExecuteReader();
        if (!reader.Read()) return null;
        return new Tag
        {
            Id = reader.GetInt32(0),
            Name = reader.GetString(1),
            Title = reader.GetString(2),
            CreatedAt = DateTime.Parse(reader.GetString(3))
        };
    }

    public int AddTag(Tag tag)
    {
        tag.CreatedAt = DateTime.Now;

        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "INSERT INTO tags (name, title, created_at) VALUES (@name, @title, @createdAt)";
        cmd.Parameters.AddWithValue("@name", tag.Name);
        cmd.Parameters.AddWithValue("@title", tag.Title);
        cmd.Parameters.AddWithValue("@createdAt", tag.CreatedAt.ToString("O"));
        cmd.ExecuteNonQuery();

        // 获取自增 ID
        cmd.CommandText = "SELECT last_insert_rowid()";
        tag.Id = (int)(long)cmd.ExecuteScalar()!;
        return tag.Id;
    }

    public bool DeleteTag(int id)
    {
        // 先获取标签名称
        var tag = GetTag(id);
        if (tag == null) return false;

        using var connection = CreateConnection();
        connection.Open();

        // 删除标签
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "DELETE FROM tags WHERE id = @id";
            cmd.Parameters.AddWithValue("@id", id);
            cmd.ExecuteNonQuery();
        }

        // 从所有链接中移除该标签
        RemoveTagFromAllLinks(connection, tag.Name);
        return true;
    }

    public bool UpdateTagName(int id, string name)
    {
        var tag = GetTag(id);
        if (tag == null) return false;

        var oldName = tag.Name;

        using var connection = CreateConnection();
        connection.Open();

        // 更新标签名称
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "UPDATE tags SET name = @name WHERE id = @id";
            cmd.Parameters.AddWithValue("@id", id);
            cmd.Parameters.AddWithValue("@name", name);
            if (cmd.ExecuteNonQuery() == 0) return false;
        }

        // 更新所有链接中的标签名
        UpdateTagNameInAllLinks(connection, oldName, name);
        return true;
    }

    public bool UpdateTagTitle(int id, string title)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE tags SET title = @title WHERE id = @id";
        cmd.Parameters.AddWithValue("@id", id);
        cmd.Parameters.AddWithValue("@title", title);
        return cmd.ExecuteNonQuery() > 0;
    }

    public List<Link> GetLinksByTag(int tagId)
    {
        var tag = GetTag(tagId);
        if (tag == null) return new List<Link>();

        using var connection = CreateConnection();
        connection.Open();
        // 使用 SQLite 的 json_each 函数查询包含指定标签的链接
        using var cmd = connection.CreateCommand();
        cmd.CommandText = @"
            SELECT url, name, title, created_at, category, page_json, tags_json, values_json
            FROM links
            WHERE EXISTS (
                SELECT 1 FROM json_each(links.tags_json) WHERE json_each.value = @tagName
            )
            ORDER BY created_at DESC";
        cmd.Parameters.AddWithValue("@tagName", tag.Name);

        var links = new List<Link>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
            links.Add(ReadLink(reader));
        return links;
    }

    #endregion

    #region 域名 CNAME 映射操作

    public bool AddDomainCname(string domain, string cname)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "INSERT OR REPLACE INTO domain_cnames (domain, cname) VALUES (@domain, @cname)";
        cmd.Parameters.AddWithValue("@domain", domain);
        cmd.Parameters.AddWithValue("@cname", cname);
        return cmd.ExecuteNonQuery() > 0;
    }

    public bool RemoveDomainCname(string domain)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "DELETE FROM domain_cnames WHERE domain = @domain";
        cmd.Parameters.AddWithValue("@domain", domain);
        return cmd.ExecuteNonQuery() > 0;
    }

    public string? GetCnameByDomain(string domain)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT cname FROM domain_cnames WHERE domain = @domain";
        cmd.Parameters.AddWithValue("@domain", domain);

        var result = cmd.ExecuteScalar();
        return result as string;
    }

    public List<string> GetDomainsByCname(string cname)
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT domain FROM domain_cnames WHERE cname = @cname";
        cmd.Parameters.AddWithValue("@cname", cname);

        var domains = new List<string>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
            domains.Add(reader.GetString(0));
        return domains;
    }

    public List<(string Domain, string Cname)> GetAllDomainCnames()
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT domain, cname FROM domain_cnames";

        var result = new List<(string, string)>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
            result.Add((reader.GetString(0), reader.GetString(1)));
        return result;
    }

    public bool RemoveAllCnames()
    {
        using var connection = CreateConnection();
        connection.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "DELETE FROM domain_cnames";
        cmd.ExecuteNonQuery();
        return true;
    }

    #endregion

    #region 辅助方法

    private static Link ReadLink(SqliteDataReader reader)
    {
        var link = new Link
        {
            Url = reader.GetString(0),
            Name = reader.GetString(1),
            Title = reader.GetString(2),
            CreatedAt = DateTime.Parse(reader.GetString(3)),
            Category = reader.GetString(4),
        };

        if (!reader.IsDBNull(5))
            link.Page = JsonSerializer.Deserialize(reader.GetString(5), HyperMarkJsonContext.Instance.Page);

        if (!reader.IsDBNull(6))
            link.Tags = JsonSerializer.Deserialize(reader.GetString(6), HyperMarkJsonContext.Instance.ListString) ?? new List<string>();

        if (!reader.IsDBNull(7))
            link.Values = JsonSerializer.Deserialize<Dictionary<string, object>>(reader.GetString(7));

        return link;
    }

    private static string? SerializeNullable<T>(T? value) where T : class
    {
        return value == null ? null : JsonSerializer.Serialize(value, JsonOptions);
    }

    /// <summary>
    /// 从链接中移除指定标签
    /// </summary>
    private static void RemoveTagFromAllLinks(SqliteConnection connection, string tagName)
    {
        // 获取所有包含该标签的链接
        using var cmd = connection.CreateCommand();
        cmd.CommandText = @"
            SELECT url, tags_json FROM links
            WHERE EXISTS (
                SELECT 1 FROM json_each(links.tags_json) WHERE json_each.value = @tagName
            )";
        cmd.Parameters.AddWithValue("@tagName", tagName);

        var updates = new List<(string url, List<string> tags)>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            var url = reader.GetString(0);
            var tags = JsonSerializer.Deserialize<List<string>>(reader.GetString(1)) ?? new List<string>();
            tags.Remove(tagName);
            updates.Add((url, tags));
        }
        reader.Close();

        foreach (var (url, tags) in updates)
        {
            using var updateCmd = connection.CreateCommand();
            updateCmd.CommandText = "UPDATE links SET tags_json = @tagsJson WHERE url = @url";
            updateCmd.Parameters.AddWithValue("@url", url);
            updateCmd.Parameters.AddWithValue("@tagsJson", JsonSerializer.Serialize(tags, HyperMarkJsonContext.Instance.ListString));
            updateCmd.ExecuteNonQuery();
        }
    }

    /// <summary>
    /// 更新所有链接中的标签名
    /// </summary>
    private static void UpdateTagNameInAllLinks(SqliteConnection connection, string oldName, string newName)
    {
        // 获取所有包含旧标签名的链接
        using var cmd = connection.CreateCommand();
        cmd.CommandText = @"
            SELECT url, tags_json FROM links
            WHERE EXISTS (
                SELECT 1 FROM json_each(links.tags_json) WHERE json_each.value = @oldName
            )";
        cmd.Parameters.AddWithValue("@oldName", oldName);

        var updates = new List<(string url, List<string> tags)>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            var url = reader.GetString(0);
            var tags = JsonSerializer.Deserialize<List<string>>(reader.GetString(1)) ?? new List<string>();
            var idx = tags.IndexOf(oldName);
            if (idx >= 0) tags[idx] = newName;
            updates.Add((url, tags));
        }
        reader.Close();

        foreach (var (url, tags) in updates)
        {
            using var updateCmd = connection.CreateCommand();
            updateCmd.CommandText = "UPDATE links SET tags_json = @tagsJson WHERE url = @url";
            updateCmd.Parameters.AddWithValue("@url", url);
            updateCmd.Parameters.AddWithValue("@tagsJson", JsonSerializer.Serialize(tags, HyperMarkJsonContext.Instance.ListString));
            updateCmd.ExecuteNonQuery();
        }
    }

    /// <summary>
    /// 根据 Link 的 Page 信息自动同步内置标签
    /// </summary>
    private static void SyncBuiltInTags(Link link)
    {
        var wanted = BuiltInTags.ResolveForLink(link);
        link.Tags.RemoveAll(t => BuiltInTags.Names.Contains(t) && !wanted.Contains(t));
        foreach (var tag in wanted)
        {
            if (!link.Tags.Contains(tag))
                link.Tags.Add(tag);
        }
    }

    public void Reload() { }

    #endregion
}
