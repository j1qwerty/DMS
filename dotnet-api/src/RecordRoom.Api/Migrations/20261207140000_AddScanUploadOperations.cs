using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261207140000_AddScanUploadOperations")]
public partial class AddScanUploadOperations : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "FileScanUploadOperations",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("SqlServer:Identity", "1, 1"),
                TargetScanId = table.Column<long>(type: "bigint", nullable: false),
                OperationId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                ResultScanId = table.Column<long>(type: "bigint", nullable: false),
                Sha256 = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                SizeBytes = table.Column<long>(type: "bigint", nullable: false),
                FileName = table.Column<string>(type: "nvarchar(260)", maxLength: 260, nullable: false),
                ContentType = table.Column<string>(type: "nvarchar(100)", maxLength: 100, nullable: false),
            },
            constraints: table => table.PrimaryKey("PK_FileScanUploadOperations", x => x.Id));

        migrationBuilder.CreateIndex(
            name: "IX_FileScanUploadOperations_TargetScanId_OperationId",
            table: "FileScanUploadOperations",
            columns: new[] { "TargetScanId", "OperationId" },
            unique: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(name: "FileScanUploadOperations");
    }
}
