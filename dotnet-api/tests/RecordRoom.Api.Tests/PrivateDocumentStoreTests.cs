using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using RecordRoom.Api.Application.Services;

namespace RecordRoom.Api.Tests;

public sealed class PrivateDocumentStoreTests
{
    [Fact]
    public async Task SavesHashesAndDeletesUploadedPdfWhileAnOpenReaderCanFinish()
    {
        var root = Path.Combine(Path.GetTempPath(), "recordroom-doc-tests", Guid.NewGuid().ToString("N"));
        var store = CreateStore(root);
        var bytes = Encoding.ASCII.GetBytes("%PDF-1.7\nRecordRoom test scan\n%%EOF");
        await using var input = new MemoryStream(bytes);
        var file = CreateFormFile(input, "scan.pdf");

        try
        {
            var result = await store.SaveAsync(file);

            Assert.True(result.IsSuccess);
            var saved = result.Value;
            Assert.Equal(bytes.LongLength, saved.SizeBytes);
            Assert.Equal("application/pdf", saved.ContentType);
            Assert.Equal(Convert.ToHexString(SHA256.HashData(bytes)), saved.Sha256);

            var opened = await store.OpenReadAsync(saved.StorageKey);
            Assert.NotNull(opened);
            await using (opened)
            {
                await store.DeleteAsync(saved.StorageKey);
                using var copy = new MemoryStream();
                await opened.CopyToAsync(copy);
                Assert.Equal(bytes, copy.ToArray());
            }

            Assert.Null(await store.OpenReadAsync(saved.StorageKey));
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void DefaultCeilingStaysUnderTheReverseProxyLimit()
    {
        // nginx allows 50M on the deploy. If the API ceiling ever rises above
        // that, oversized files die at the proxy with a bare 413 instead of
        // reaching the friendly validation message here.
        Assert.True(PrivateDocumentStore.DefaultMaxUploadBytes < 50L * 1024 * 1024);
    }

    [Fact]
    public async Task RejectsAnImageExtensionWhoseContentIsNotAnImage()
    {
        var root = Path.Combine(Path.GetTempPath(), "recordroom-doc-tests", Guid.NewGuid().ToString("N"));
        var store = CreateStore(root);
        var bytes = Encoding.ASCII.GetBytes("%PDF-1.7\nnot a png");
        await using var input = new MemoryStream(bytes);
        var file = CreateFormFile(input, "scan.png");

        try
        {
            var result = await store.SaveAsync(file);
            Assert.False(result.IsSuccess);
            Assert.Contains(result.Errors, error => error.Message.Contains("does not match", StringComparison.OrdinalIgnoreCase));
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task ImportedPdfPageRetryReusesOnlyIdenticalContent()
    {
        var root = Path.Combine(Path.GetTempPath(), "recordroom-doc-tests", Guid.NewGuid().ToString("N"));
        var store = CreateStore(root);
        var jobId = Guid.NewGuid();
        var bytes = new byte[] { 0x89, 0x50, 0x4E, 0x47, 1, 2, 3 };

        try
        {
            var first = await store.SaveImportedPdfPageAsync(jobId, 3, bytes, "source-page.png");
            var retry = await store.SaveImportedPdfPageAsync(jobId, 3, bytes, "source-page.png");
            var conflict = await store.SaveImportedPdfPageAsync(
                jobId, 3, [0x89, 0x50, 0x4E, 0x47, 9], "source-page.png");

            Assert.True(first.IsSuccess);
            Assert.True(retry.IsSuccess);
            Assert.Equal(first.Value.StorageKey, retry.Value.StorageKey);
            Assert.False(conflict.IsSuccess);
            Assert.Contains(conflict.Errors, error => error.Message.Contains("different content", StringComparison.Ordinal));

            await using var opened = await store.OpenReadAsync(first.Value.StorageKey);
            Assert.NotNull(opened);
            using var copy = new MemoryStream();
            await opened!.CopyToAsync(copy);
            Assert.Equal(bytes, copy.ToArray());
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    private static PrivateDocumentStore CreateStore(string root)
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["FileStorage:RootPath"] = root,
                ["FileStorage:MaxUploadBytes"] = "1048576",
            })
            .Build();
        return new PrivateDocumentStore(configuration, new TestHostEnvironment(), NullLogger<PrivateDocumentStore>.Instance);
    }

    private static FormFile CreateFormFile(Stream stream, string filename) => new(
        stream, 0, stream.Length, "document", filename)
    {
        Headers = new HeaderDictionary(),
        ContentType = filename.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase)
            ? "application/pdf"
            : "image/png",
    };

    private sealed class TestHostEnvironment : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = "Testing";
        public string ApplicationName { get; set; } = "RecordRoom.Api.Tests";
        public string ContentRootPath { get; set; } = Path.GetTempPath();
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
