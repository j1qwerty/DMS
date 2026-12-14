using System.Globalization;
using UglyToad.PdfPig;
using UglyToad.PdfPig.DocumentLayoutAnalysis.WordExtractor;

internal static class DemoRecords
{
    record Sample(string Title, string Subject, string Status, string Size, bool Attach = true);
    static readonly Sample[] Samples =
    [
        new("Cedar station inspection register", "Signal cabin and platform inspection", "Captured", "A4"),
        new("Cedar station track layout", "Track alignment and survey markers", "Captured", "A0"),
        new("River bridge measurement book", "Bridge deck measurements", "Pending Verification", "A4"),
        new("Water tower maintenance log", "Pump inspection and routine maintenance", "Pending Verification", "Letter"),
        new("Depot electrical safety certificate", "Switchboard and earthing inspection", "Verified", "A4"),
        new("Platform lighting renewal", "Lighting completion report", "Upload Pending", "A4"),
        new("East yard land survey", "Parcel boundaries and drainage", "Draft", "A4", false),
        new("Workshop equipment inventory", "Retired equipment transfer list", "Draft", "A4", false),
        new("Cedar yard redevelopment", "Drainage layout and survey notes", "Captured", "A4")
    ];

    public static async Task Seed(Db db, IConfiguration env, Staff maker, Staff reviewer, Staff uploader)
    {
        var keys = Enumerable.Range(1, Samples.Length).Select(i => $"DEMO-RR-{i:D3}").ToArray();
        var existing = await db.Records.Where(r => keys.Contains(r.Number)).Select(r => r.Number).ToListAsync();
        if (existing.Count == keys.Length) return;

        var department = await Master(db, "Department", "DEMO-ENG", "Engineering archive", "इंजीनियरिंग अभिलेखागार");
        var institution = await Master(db, "Institution", "DEMO-CEDAR", "Cedar division", "सीडर मंडल");
        var kind = await Master(db, "Kind", "DEMO-ENG", "Engineering record", "इंजीनियरिंग अभिलेख");
        var affiliation = await db.Masters.SingleAsync(m => m.Group == "Affiliation" && m.Code == "IN");
        var sizes = await db.Masters.Where(m => m.Group == "Size").ToDictionaryAsync(m => m.Code);
        var config = await db.Set<Config>().SingleAsync();
        var template = await db.Set<Template>().FirstOrDefaultAsync(t => t.Kind == kind.Id && t.Affiliation == null && t.Active);
        if (template == null)
        {
            template = new Template
            {
                Kind = kind.Id, Revision = 1,
                Schema = Pack(new[] { new Field("subject", "Subject", "विषय", "text", Required: true) })
            };
            db.Add(template);
        }
        var batch = await db.Set<Batch>().FirstOrDefaultAsync(b => b.Department == department.Id && b.Name == "Cedar inspection digitization");
        if (batch == null)
        {
            batch = new Batch
            {
                Department = department.Id, Institution = institution.Id, Name = "Cedar inspection digitization",
                Operator = maker.Id, Source = "Engineering archive", Priority = "Normal", Status = "In Progress",
                Due = DateOnly.FromDateTime(Now.UtcDateTime.AddDays(14)), Remarks = "Sample capture batch"
            };
            db.Add(batch);
        }
        await db.SaveChangesAsync();

        foreach (var (sample, index) in Samples.Select((item, index) => (item, index)))
        {
            if (existing.Contains(keys[index])) continue;
            var record = new Entry
            {
                Number = keys[index], Request = Guid.NewGuid(), Title = sample.Title,
                Department = department.Id, Institution = institution.Id, Kind = kind.Id,
                Affiliation = affiliation.Id, Size = sizes[sample.Size == "A0" ? "A4" : sample.Size].Id, TemplateId = template.Id,
                Metadata = Pack(new { subject = sample.Subject }),
                Fields = [new IndexedValue { Key = "subject", Value = sample.Subject }],
                Status = sample.Status, Maker = maker.Id, BatchId = index <= 2 ? batch.Id : null
            };
            void History(string action, string before, string after, Staff actor) =>
                record.Events.Add(new Change { Action = action, Before = before, After = after, ActorId = actor.Id, Actor = actor.Name, Revision = 1 });
            History("create", "", "Draft", maker);
            if (sample.Attach)
            {
                record.Files.Add(await WriteDocument(env, sample, record.Number, maker.Id, sizes[sample.Size].Id));
                if (sample.Title == "Cedar yard redevelopment")
                    record.Files.Add(await WriteDocument(env, sample with { Title = "Drainage layout", Size = "A0" }, record.Number + "-map", maker.Id, sizes["A0"].Id));
                if (sample.Size == "A0")
                    record.Files.Add(await WriteDocument(env, sample with { Title = "Track survey notes", Size = "A4" }, record.Number + "-notes", maker.Id, record.Size));
                History("capture", "In Progress", "Captured", maker);
                if (sample.Status != "Captured")
                {
                    History("index", "Captured", "Indexed", maker);
                    History("submit", "Indexed", "Pending Verification", maker);
                }
                if (sample.Status is "Verified" or "Upload Pending") History("approve", "Pending Verification", "Verified", reviewer);
                if (sample.Status == "Upload Pending") History("enqueue", "Verified", "Upload Pending", uploader);
            }
            db.Add(record);
            await db.SaveChangesAsync();
            if (sample.Status == "Upload Pending")
            {
                var file = record.Files.Single();
                db.Add(new Delivery
                {
                    EntryId = record.Id, ActorId = uploader.Id, Revision = record.Revision, Mode = "Manual",
                    ConfigVersion = config.Version, Timeout = config.Timeout, Limit = config.Attempts,
                    Manifest = Pack(new[] { new { file.Id, file.Sha, file.Edition } })
                });
            }
            db.Logs.Add(new Audit
            {
                Action = "records.seed", Category = "records", Actor = "Demo seeder", Channel = "System",
                Method = "INIT", Target = $"/api/records/{record.Id}", RecordNumber = record.Number,
                EntryId = record.Id, Department = record.Department, Revision = record.Revision, Result = "201",
                Correlation = record.Request.ToString()
            });
        }
        await db.SaveChangesAsync();
    }

    static async Task<Master> Master(Db db, string group, string code, string en, string hi)
    {
        var row = await db.Masters.SingleOrDefaultAsync(m => m.Group == group && m.Code == code);
        if (row != null) return row;
        row = new Master { Group = group, Code = code, En = en, Hi = hi, Sort = 10 };
        db.Masters.Add(row);
        await db.SaveChangesAsync();
        return row;
    }

    static async Task<Asset> WriteDocument(IConfiguration env, Sample sample, string code, int maker, int size)
    {
        var file = new Asset
        {
            Request = Guid.NewGuid(), ActorId = maker, Size = size, Count = 2, Progress = 2, State = "Completed",
            Name = code + ".pdf", Path = Path.Combine("demo", code + ".pdf"), Mime = "application/pdf",
            Provenance = "Generated development sample"
        };
        var bytes = MakePdf(sample);
        var destination = Documents.PathOf(env, file);
        Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
        await File.WriteAllBytesAsync(destination, bytes);
        file.Bytes = bytes.Length;
        file.Sha = Convert.ToHexString(SHA256.HashData(bytes));
        using var pdf = PdfDocument.Open(bytes);
        foreach (var page in pdf.GetPages())
        {
            var words = page.GetWords(NearestNeighbourWordExtractor.Instance).Where(w => !string.IsNullOrWhiteSpace(w.Text))
                .OrderByDescending(w => Math.Round(w.BoundingBox.Bottom / 4)).ThenBy(w => w.BoundingBox.Left)
                .Select(w => new ReaderWorker.Word(w.Text, w.BoundingBox.Left / page.Width,
                    1 - w.BoundingBox.Top / page.Height, w.BoundingBox.Width / page.Width, w.BoundingBox.Height / page.Height)).ToArray();
            file.Pages.Add(new Leaf { Page = page.Number, Native = string.Join(" ", words.Select(w => w.Text)), NativeBoxes = Pack(words) });
        }
        return file;
    }

    // Standard PDF font and plain ASCII fixtures keep seeding independent of system fonts and OCR.
    static byte[] MakePdf(Sample sample)
    {
        var (width, height) = sample.Size switch { "A0" => (2384, 3370), "Letter" => (612, 792), _ => (595, 842) };
        string Page(int content) => $"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {width} {height}] /Resources << /Font << /F1 5 0 R >> >> /Contents {content} 0 R >>";
        string Stream(params string[] lines)
        {
            var scale = width / 595.0;
            var transform = FormattableString.Invariant($"{scale:F4} 0 0 {scale:F4} 0 0 cm");
            var content = transform + "\nBT /F1 18 Tf 28 TL 42 " + Math.Round(height / scale - 58) + " Td\n" +
                string.Join("\nT*\n", lines.Select(line => $"({line}) Tj")) + "\nET\n";
            return $"<< /Length {content.Length} >>\nstream\n{content}endstream";
        }
        string[] objects =
        [
            "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
            Page(6), Page(7), "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            Stream(sample.Title, "Cedar division - engineering archive", "Demonstration record"),
            Stream("Field notes", sample.Subject, "Cedar Index", "Keep the original with the record.")
        ];
        var pdf = new StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        for (var i = 0; i < objects.Length; i++)
        {
            offsets.Add(pdf.Length);
            pdf.Append($"{i + 1} 0 obj\n{objects[i]}\nendobj\n");
        }
        var start = pdf.Length;
        pdf.Append($"xref\n0 {objects.Length + 1}\n0000000000 65535 f \n");
        foreach (var offset in offsets) pdf.Append(offset.ToString("D10", CultureInfo.InvariantCulture)).Append(" 00000 n \n");
        pdf.Append($"trailer\n<< /Size {objects.Length + 1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n");
        return Encoding.ASCII.GetBytes(pdf.ToString());
    }
}
