using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261205170000_AddAttachmentOcrFullTextSearch")]
public partial class AddAttachmentOcrFullTextSearch : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        // OcrPagesJson is the persisted page-number -> text map for standalone
        // attachments. FTS change tracking keeps OCR corrections, reruns and
        // clears searchable without copying stale text into a second store.
        migrationBuilder.Sql("""
IF FULLTEXTSERVICEPROPERTY('IsFullTextInstalled') > 0
   AND EXISTS (SELECT 1 FROM sys.tables WHERE name = 'RecordFileDocuments')
   AND NOT EXISTS (SELECT 1 FROM sys.fulltext_indexes i
                   JOIN sys.objects o ON o.object_id = i.object_id
                   WHERE o.name = 'RecordFileDocuments')
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.fulltext_catalogs WHERE name = 'RecordRoomFt')
        CREATE FULLTEXT CATALOG RecordRoomFt;

    CREATE FULLTEXT INDEX ON RecordFileDocuments
        (OcrPagesJson)
        KEY INDEX PK_RecordFileDocuments
        ON RecordRoomFt
        WITH CHANGE_TRACKING AUTO;
END
""");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
IF FULLTEXTSERVICEPROPERTY('IsFullTextInstalled') > 0
   AND EXISTS (SELECT 1 FROM sys.fulltext_indexes i
               JOIN sys.objects o ON o.object_id = i.object_id
               WHERE o.name = 'RecordFileDocuments')
    DROP FULLTEXT INDEX ON RecordFileDocuments;
""");
    }
}
