using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261205220000_AddDocumentOcrPageOutcomes")]
public partial class AddDocumentOcrPageOutcomes : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<int>(
            name: "PagesSucceeded",
            table: "DocumentOcrJobs",
            type: "int",
            nullable: false,
            defaultValue: 0);

        migrationBuilder.AddColumn<int>(
            name: "PagesBlank",
            table: "DocumentOcrJobs",
            type: "int",
            nullable: false,
            defaultValue: 0);

        migrationBuilder.AddColumn<int>(
            name: "PagesFailed",
            table: "DocumentOcrJobs",
            type: "int",
            nullable: false,
            defaultValue: 0);

        migrationBuilder.AddColumn<string>(
            name: "PageOutcomesJson",
            table: "DocumentOcrJobs",
            type: "nvarchar(max)",
            nullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(name: "PagesSucceeded", table: "DocumentOcrJobs");
        migrationBuilder.DropColumn(name: "PagesBlank", table: "DocumentOcrJobs");
        migrationBuilder.DropColumn(name: "PagesFailed", table: "DocumentOcrJobs");
        migrationBuilder.DropColumn(name: "PageOutcomesJson", table: "DocumentOcrJobs");
    }
}
