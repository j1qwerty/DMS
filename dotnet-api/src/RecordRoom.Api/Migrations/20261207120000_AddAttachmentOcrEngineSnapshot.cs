using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261207120000_AddAttachmentOcrEngineSnapshot")]
public partial class AddAttachmentOcrEngineSnapshot : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>("Engine", "DocumentOcrJobs", type: "nvarchar(32)", maxLength: 32, nullable: true);
        migrationBuilder.AddColumn<string>("Languages", "DocumentOcrJobs", type: "nvarchar(64)", maxLength: 64, nullable: true);
        migrationBuilder.AddColumn<string>("Model", "DocumentOcrJobs", type: "nvarchar(256)", maxLength: 256, nullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn("Engine", "DocumentOcrJobs");
        migrationBuilder.DropColumn("Languages", "DocumentOcrJobs");
        migrationBuilder.DropColumn("Model", "DocumentOcrJobs");
    }
}
