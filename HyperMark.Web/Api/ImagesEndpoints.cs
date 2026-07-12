using HyperMark;
using HyperMark.Models;
using HyperMark.Storage;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

namespace HyperMark.Web;

/// <summary>
/// 图片端点（/api/images）
/// </summary>
public static class ImagesEndpoints
{
    public static void MapImagesEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/images");

        // 上传本地图片
        group.MapPost("", async (HttpRequest req, IStorage storage) =>
        {
            var form = await req.ReadFormAsync();
            var file = form.Files.GetFile("file");
            if (file == null || file.Length == 0)
                return Results.BadRequest(new ErrorResponse("请上传图片文件"));

            // 验证文件类型
            var contentType = file.ContentType ?? string.Empty;
            if (!contentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase))
                return Results.BadRequest(new ErrorResponse("只支持上传图片文件（image/*）"));

            var title = form["title"].ToString();
            var description = form["description"].ToString();
            var sourceUrl = form["sourceUrl"].ToString();

            var image = new Image
            {
                Title = title ?? string.Empty,
                Description = description ?? string.Empty,
                FileName = file.FileName,
                ContentType = contentType,
                SourceUrl = string.IsNullOrEmpty(sourceUrl) ? null : sourceUrl
            };

            using var stream = file.OpenReadStream();
            if (!storage.AddImage(image, stream))
                return Results.BadRequest(new ErrorResponse("图片已存在或上传失败"));

            return Results.Ok(new MessageResponse("图片上传成功"));
        })
        .DisableAntiforgery();

        // 收藏远程图片链接
        group.MapPost("/link", (AddImageLinkRequest request, IStorage storage) =>
        {
            if (string.IsNullOrWhiteSpace(request.Url))
                return Results.BadRequest(new ErrorResponse("请提供图片 URL"));

            var ext = Path.GetExtension(request.Url)?.Split('?')[0] ?? ".png";
            if (string.IsNullOrEmpty(ext)) ext = ".png";

            var image = new Image
            {
                Title = request.Title ?? string.Empty,
                Description = request.Description ?? string.Empty,
                FileName = Path.GetFileName(request.Url.Split('?')[0]) ?? "remote" + ext,
                ContentType = GetContentType(ext),
                FilePath = request.Url,
                Extension = ext,
                SourceUrl = request.SourceUrl
            };

            if (!storage.AddImageLink(image))
                return Results.BadRequest(new ErrorResponse("图片链接已存在或收藏失败"));

            return Results.Ok(new MessageResponse("图片链接收藏成功"));
        });

        // 获取图片列表
        group.MapGet("", (int? limit, int? offset, IStorage storage) =>
        {
            var images = storage.GetImages();
            var total = images.Count;
            var skip = offset ?? 0;
            var take = limit ?? 20;
            var data = images.Skip(skip).Take(take).ToList();
            return Results.Ok(new PagedImageResponse(data, total, take, skip));
        });

        // 搜索图片
        group.MapGet("/search", (string keyword, int? limit, IStorage storage) =>
        {
            var take = limit ?? 20;
            var images = storage.SearchImages(keyword, take);
            return Results.Ok(new ImageSearchResponse(images, images.Count, keyword));
        });

        // 获取图片元信息
        group.MapGet("/{id}", (string id, IStorage storage) =>
        {
            var image = storage.GetImage(id);
            if (image == null)
                return Results.NotFound(new ErrorResponse("图片不存在"));
            return Results.Ok(image);
        });

        // 获取图片文件
        group.MapGet("/{id}/file", (string id, IStorage storage) =>
        {
            var image = storage.GetImage(id);
            if (image == null)
                return Results.NotFound(new ErrorResponse("图片不存在"));

            // 远程图片重定向
            if (image.IsRemote)
                return Results.Redirect(image.FilePath);

            // 本地图片返回文件流
            var stream = storage.GetImageStream(id);
            if (stream == null)
                return Results.NotFound(new ErrorResponse("图片文件不存在"));

            return Results.File(stream, image.ContentType);
        });

        // 更新图片元信息
        group.MapPut("/{id}", (string id, UpdateImageRequest request, IStorage storage) =>
        {
            var image = storage.GetImage(id);
            if (image == null)
                return Results.NotFound(new ErrorResponse("图片不存在"));

            if (request.Title != null) image.Title = request.Title;
            if (request.Description != null) image.Description = request.Description;

            if (!storage.UpdateImage(image))
                return Results.BadRequest(new ErrorResponse("更新失败"));

            return Results.Ok(new MessageResponse("图片信息已更新"));
        });

        // 删除图片
        group.MapDelete("/{id}", (string id, IStorage storage) =>
        {
            if (!storage.DeleteImage(id))
                return Results.NotFound(new ErrorResponse("图片不存在"));

            return Results.Ok(new MessageResponse("图片已删除"));
        });
    }

    private static string GetContentType(string ext)
    {
        return ext.ToLowerInvariant() switch
        {
            ".jpg" or ".jpeg" => "image/jpeg",
            ".png" => "image/png",
            ".gif" => "image/gif",
            ".webp" => "image/webp",
            ".svg" => "image/svg+xml",
            ".bmp" => "image/bmp",
            _ => "application/octet-stream"
        };
    }
}
