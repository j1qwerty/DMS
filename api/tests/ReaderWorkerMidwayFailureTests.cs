using Microsoft.EntityFrameworkCore;
using System.Security.Cryptography;
using System.Text;
using Xunit;

public sealed class ReaderWorkerMidwayFailureTests
{
    [RequiresJobSqlFact]
    public async Task RecognitionFailureContinuesAcrossPagesAndFailsWhenAnUnindexedPageHasNoText()
    {
        await using var fixture = await WorkerFixture.CreateAsync();
        fixture.Env["Tesseract"] = Path.Combine(fixture.Vault, "missing-test-ocr.exe");

        int assetId;
        var bytes = TwoPagePdfWithBlankSecondPage();
        await using (var db = fixture.CreateDb())
        {
            var asset = await db.Assets.Include(a => a.Pages).OrderBy(a => a.Id).FirstAsync();
            db.Set<Leaf>().RemoveRange(asset.Pages);
            asset.Pages.Clear();
            var path = "jobs/midway-failure.pdf";
            var destination = Documents.PathOf(fixture.Env, new Asset { Path = path });
            Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
            await File.WriteAllBytesAsync(destination, bytes);
            asset.Path = path;
            asset.Bytes = bytes.Length;
            asset.Sha = Convert.ToHexString(SHA256.HashData(bytes));
            asset.Count = 2;
            asset.Mime = "application/pdf";
            asset.Pages.Add(new Leaf { Page = 1 });
            asset.Pages.Add(new Leaf { Page = 2 });
            asset.State = "Queued";
            asset.Progress = 0;
            asset.Error = "";
            await db.SaveChangesAsync();
            assetId = asset.Id;
        }

        Assert.True(await fixture.RunOneAsync());

        await using (var db = fixture.CreateDb())
        {
            var asset = await db.Assets.Include(a => a.Pages).SingleAsync(a => a.Id == assetId);
            var first = asset.Pages.Single(p => p.Page == 1);
            var second = asset.Pages.Single(p => p.Page == 2);
            Assert.Equal("Failed", asset.State);
            Assert.Equal(2, asset.Progress);
            Assert.Contains("First page known text", first.Native);
            Assert.True(first.RecognitionFailed);
            Assert.True(second.RecognitionFailed);
            Assert.Equal("", second.Native);
            Assert.Equal("", second.Machine);
        }
    }

    private static byte[] TwoPagePdfWithBlankSecondPage()
    {
        const string firstPage = "BT /F1 18 Tf 40 700 Td (First page known text) Tj ET\n";
        var objects = new[]
        {
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
            $"<< /Length {firstPage.Length} >>\nstream\n{firstPage}endstream",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>",
            "<< /Length 0 >>\nstream\n\nendstream"
        };
        var pdf = new StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        for (var i = 0; i < objects.Length; i++)
        {
            offsets.Add(pdf.Length);
            pdf.Append($"{i + 1} 0 obj\n{objects[i]}\nendobj\n");
        }
        var start = pdf.Length;
        pdf.Append($"xref\n0 {objects.Length + 1}\n0000000000 65535 f \n");
        foreach (var offset in offsets) pdf.Append(offset.ToString("D10")).Append(" 00000 n \n");
        pdf.Append($"trailer\n<< /Size {objects.Length + 1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n");
        return Encoding.ASCII.GetBytes(pdf.ToString());
    }
}
