using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261205200000_AddDocumentUploadOperationId")]
public partial class AddDocumentUploadOperationId : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<Guid>(
            name: "UploadOperationId",
            table: "RecordFileDocuments",
            type: "uniqueidentifier",
            nullable: true);

        migrationBuilder.CreateIndex(
            name: "IX_RecordFileDocuments_RecordFileId_UploadOperationId",
            table: "RecordFileDocuments",
            columns: new[] { "RecordFileId", "UploadOperationId" },
            unique: true,
            filter: "[UploadOperationId] IS NOT NULL");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex(
            name: "IX_RecordFileDocuments_RecordFileId_UploadOperationId",
            table: "RecordFileDocuments");

        migrationBuilder.DropColumn(
            name: "UploadOperationId",
            table: "RecordFileDocuments");
    }
}
