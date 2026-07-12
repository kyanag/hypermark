namespace HyperMark.Models;

/// <summary>
/// 图片收藏模型
/// </summary>
public class Image
{
    /// <summary>
    /// 图片唯一标识（基于内容 hash 生成）
    /// </summary>
    public string Id { get; set; } = string.Empty;

    /// <summary>
    /// 图片标题（用户自定义）
    /// </summary>
    public string Title { get; set; } = string.Empty;

    /// <summary>
    /// 图片描述（用于搜索召回）
    /// </summary>
    public string Description { get; set; } = string.Empty;

    /// <summary>
    /// 原始文件名
    /// </summary>
    public string FileName { get; set; } = string.Empty;

    /// <summary>
    /// 文件 MIME 类型（如 image/png, image/jpeg）
    /// </summary>
    public string ContentType { get; set; } = string.Empty;

    /// <summary>
    /// 文件大小（字节）
    /// </summary>
    public long FileSize { get; set; }

    /// <summary>
    /// 文件内容 SHA256 哈希值
    /// </summary>
    public string Hash { get; set; } = string.Empty;

    /// <summary>
    /// 文件扩展名（如 .png, .jpg）
    /// </summary>
    public string Extension { get; set; } = string.Empty;

    /// <summary>
    /// 文件路径
    /// - 本地图片：相对于 images 根目录的路径（如 ab/cd/ef/hash.png）
    /// - 远程图片：以 http/https 开头的完整 URL
    /// </summary>
    public string FilePath { get; set; } = string.Empty;

    /// <summary>
    /// 图片来源 URL（可选，记录图片来源网页地址）
    /// </summary>
    public string? SourceUrl { get; set; }

    /// <summary>
    /// 收藏时间
    /// </summary>
    public DateTime CreatedAt { get; set; }

    /// <summary>
    /// 更新时间
    /// </summary>
    public DateTime UpdatedAt { get; set; }

    /// <summary>
    /// 扩展数据
    /// </summary>
    public Dictionary<string, object>? Values { get; set; }

    /// <summary>
    /// 判断是否为远程图片
    /// </summary>
    public bool IsRemote => FilePath.StartsWith("http://") || FilePath.StartsWith("https://");
}

/// <summary>
/// 图片索引文件结构
/// </summary>
public class ImageIndex
{
    /// <summary>
    /// 图片列表
    /// </summary>
    public List<Image> Images { get; set; } = [];

    /// <summary>
    /// 索引版本号
    /// </summary>
    public int Version { get; set; } = 1;
}
