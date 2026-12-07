using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261207150000_AddIssueCreateOperations")]
public partial class AddIssueCreateOperations : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "IssueCreateOperations",
            columns: table => new
            {
                IssuerUserId = table.Column<int>(type: "int", nullable: false),
                RequestId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                RequestFingerprint = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                IssueReceiptId = table.Column<long>(type: "bigint", nullable: false),
                CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_IssueCreateOperations", x => new { x.IssuerUserId, x.RequestId });
                table.ForeignKey(
                    name: "FK_IssueCreateOperations_IssueReceipts_IssueReceiptId",
                    column: x => x.IssueReceiptId,
                    principalTable: "IssueReceipts",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateIndex(
            name: "IX_IssueCreateOperations_IssueReceiptId",
            table: "IssueCreateOperations",
            column: "IssueReceiptId");
    }

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.DropTable(name: "IssueCreateOperations");
}
