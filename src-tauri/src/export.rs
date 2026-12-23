use crate::db::Database;
use anyhow::{Context, Result};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use umya_spreadsheet::structs::drawing::spreadsheet::{
    EditAsValues, MarkerType, TwoCellAnchor,
};
use umya_spreadsheet::structs::Image;
use umya_spreadsheet::{reader, writer};

const PHOTO_COLUMN_WIDTH: f64 = 50.0;
const PHOTO_ROW_HEIGHT_POINTS: f64 = 400.0;
const PHOTO_CELL_WIDTH_PX: f64 = 355.0;
const PHOTO_CELL_HEIGHT_PX: f64 = PHOTO_ROW_HEIGHT_POINTS * 4.0 / 3.0;
const PHOTO_PADDING_PX: f64 = 3.0;
const EMU_PER_PIXEL: f64 = 9525.0;

pub fn export_batch(
    db: &Database,
    batch_id: i64,
    output_dir: PathBuf,
    resource_dir: PathBuf,
) -> Result<Vec<String>> {
    let mut files = Vec::new();
    for brand in db.list_brands(batch_id)? {
        if db.list_brand_cartons(batch_id, brand.id)?.iter().any(|carton| carton.status == "completed") {
            files.extend(export_brand(db, batch_id, brand.id, output_dir.clone(), resource_dir.clone())?);
        }
    }
    if files.is_empty() { anyhow::bail!("当前批次没有已完成的箱号可导出") }
    Ok(files)
}

pub fn export_brand(
    db: &Database,
    batch_id: i64,
    brand_id: i64,
    output_dir: PathBuf,
    resource_dir: PathBuf,
) -> Result<Vec<String>> {
    if !db.list_brand_cartons(batch_id, brand_id)?.iter().any(|carton| carton.status == "completed") {
        anyhow::bail!("当前品牌没有已完成的箱号可导出")
    }
    fs::create_dir_all(&output_dir)?;
    let seal_template = find_template(&resource_dir, "template-2.xlsx")?;
    let report_template = find_template(&resource_dir, "template-1.xlsx")?;
    let date: String = db.connection().query_row(
        "SELECT inspection_date FROM batches WHERE id=?",
        [batch_id],
        |r| r.get(0),
    )?;
    let brand_name: String = db.connection().query_row(
        "SELECT name FROM brands WHERE id=? AND batch_id=?", [brand_id, batch_id], |r| r.get(0),
    )?;
    let safe = date.replace('-', "");
    let brand_safe = safe_filename(&brand_name);
    let inspected: i64 = db.list_brand_cartons(batch_id, brand_id)?.iter().filter(|c| c.status == "completed").map(|c| c.inspected_qty).sum();
    let suffix = format!("{} {}-抽检{}件", brand_safe, safe, inspected);
    let seal_out = output_dir.join(format!("封箱单 {suffix}.xlsx"));
    let report_out = output_dir.join(format!("入库质检报告 {suffix}.xlsx"));
    export_seal(db, batch_id, brand_id, &seal_template, &seal_out)?;
    export_report(db, batch_id, brand_id, &report_template, &report_out)?;
    Ok(vec![
        seal_out.to_string_lossy().to_string(),
        report_out.to_string_lossy().to_string(),
    ])
}

fn safe_filename(value: &str) -> String {
    value.chars().map(|c| if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') { '_' } else { c }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{BatchInput, CartonProductImport, PhotoInput, RecordInput};
    use uuid::Uuid;

    #[test]
    fn exports_current_seal_and_report_mappings() {
        let root = std::env::temp_dir().join(format!("clothes-qa-export-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let mut db = Database::open(root.join("test.db"), root.join("photos")).unwrap();
        let batch_id = db.create_batch(BatchInput {
            batch_no: "EXPORT-TEST".into(),
            inspection_date: "2026-07-16".into(),
        }).unwrap();
        let carton_id = db.create_carton(batch_id, "001".into()).unwrap();
        db.import_cartons(batch_id, vec![CartonProductImport {
            carton_no: "001".into(),
            upc: "SKU001".into(),
            item_no: String::new(),
            color_name: String::new(),
            color_no: String::new(),
            description: String::new(),
            size_dimension: String::new(),
            carton_count: None,
            units_per_carton: 1,
            total_units: None,
        }]).unwrap();
        db.create_record(RecordInput {
            batch_id,
            carton_id,
            barcode: "SKU-001".into(),
            grade: "B".into(),
            quantity: 17,
            exception_reason: "备注内容".into(),
            photos: vec![PhotoInput {
                name: "sample.png".into(),
                data_base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=".into(),
            }],
        }).unwrap();
        db.create_record(RecordInput {
            batch_id,
            carton_id,
            barcode: "SKU-D".into(),
            grade: "D".into(),
            quantity: 50,
            exception_reason: "Cannot repair".into(),
            photos: vec![PhotoInput {
                name: "d-photo.png".into(),
                data_base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=".into(),
            }],
        })
        .unwrap();
        db.complete_carton(carton_id).unwrap();
        db.create_record(RecordInput {
            batch_id,
            carton_id,
            barcode: "SKU-A-WITH-PHOTO".into(),
            grade: "A".into(),
            quantity: 1,
            exception_reason: "A级备注".into(),
            photos: vec![PhotoInput {
                name: "a-photo.png".into(),
                data_base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=".into(),
            }],
        })
        .unwrap();
        let resource_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .to_path_buf();
        let files = export_batch(&db, batch_id, root.clone(), resource_dir).unwrap();
        let book = reader::xlsx::read(Path::new(&files[0])).unwrap();
        let sheet = book.get_sheet_by_name("001").unwrap();
        assert_eq!(*sheet.get_row_dimension(&1).unwrap().get_height(), 61.0);
        assert_eq!(*sheet.get_cell("A1").unwrap().get_style().get_font().unwrap().get_size(), 22.0);
        assert!(sheet.get_merge_cells().iter().any(|range| range.get_range() == "A1:G1"));
        assert_eq!(sheet.get_value("G3"), "备注内容");
        assert_eq!(sheet.get_value("H3"), "");
        assert_eq!(sheet.get_value("A21"), "小计Total");
        assert_eq!(*sheet.get_row_dimension(&20).unwrap().get_height(), 24.0);
        assert_eq!(*sheet.get_row_dimension(&21).unwrap().get_height(), 63.0);
        let report = reader::xlsx::read(Path::new(&files[1])).unwrap();
        assert_eq!(report.get_sheet_count(), 5);
        assert!(report.get_sheet_by_name("质检报告").is_none());
        let photos = report.get_sheet_by_name("瑕疵照片 Sample").unwrap();
        assert_eq!(*photos.get_row_dimension(&2).unwrap().get_height(), 400.0);
        assert_eq!(photos.get_value("A2"), "备注内容");
        assert_eq!(photos.get_value("B2"), "B");
        assert_eq!(photos.get_value("C2"), "1");
        assert_eq!(photos.get_value("D2"), "001");
        assert_eq!(photos.get_value("E2"), "SKU-001");
        assert_eq!(photos.get_value("F2"), "N/A");
        assert_eq!(photos.get_value("B18"), "B");
        assert_eq!(photos.get_value("B19"), "D");
        assert_eq!(photos.get_value("C19"), "50");
        assert_eq!(photos.get_value("B20"), "A");
        assert_eq!(photos.get_value("E20"), "SKU-A-WITH-PHOTO");
        assert_eq!(
            photos.get_cell("A19").unwrap().get_style(),
            photos.get_cell("A2").unwrap().get_style()
        );
        let grade_b = report.get_sheet_by_name("B 可修").unwrap();
        assert_eq!(grade_b.get_value("A2"), "");
        assert_eq!(grade_b.get_value("B2"), "001");
        assert_eq!(grade_b.get_value("C2"), "SKU-001");
        assert_eq!(grade_b.get_value("F2"), "备注内容");
        assert_eq!(grade_b.get_value("C18"), "SKU-001");
        let grade_d = report.get_sheet_by_name("D 可增值").unwrap();
        assert_eq!(grade_d.get_value("C2"), "SKU-D");
        for column in ["G", "H", "I"] {
            assert_eq!(*photos.get_column_dimension(column).unwrap().get_width(), 50.0);
        }
        assert_eq!(photos.get_image_collection().len(), 19);
        let image = &photos.get_image_collection()[0];
        let anchor = image.get_two_cell_anchor().unwrap();
        assert_eq!(anchor.get_from_marker().get_coordinate(), "G2");
        assert_eq!(anchor.get_to_marker().get_coordinate(), "G2");
        assert!(*anchor.get_from_marker().get_col_off() > 0);
        assert!(*anchor.get_from_marker().get_row_off() > 0);
        assert!(*anchor.get_to_marker().get_col_off() < (PHOTO_CELL_WIDTH_PX * EMU_PER_PIXEL) as i32);
        assert!(*anchor.get_to_marker().get_row_off() < (PHOTO_CELL_HEIGHT_PX * EMU_PER_PIXEL) as i32);
    }

    #[test]
    fn exports_only_completed_cartons_and_leaves_no_d_note_blank() {
        let root = std::env::temp_dir().join(format!("clothes-qa-export-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let mut db = Database::open(root.join("test.db"), root.join("photos")).unwrap();
        let batch_id = db
            .create_batch(BatchInput {
                batch_no: "COMPLETED-ONLY".into(),
                inspection_date: "2026-08-02".into(),
            })
            .unwrap();
        let completed_id = db.create_carton(batch_id, "001".into()).unwrap();
        let incomplete_id = db.create_carton(batch_id, "002".into()).unwrap();
        let photo = || PhotoInput {
            name: "sample.png".into(),
            data_base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=".into(),
        };
        for (carton_id, barcode) in [(completed_id, "DONE"), (incomplete_id, "NOT-DONE")] {
            db.create_record(RecordInput {
                batch_id,
                carton_id,
                barcode: barcode.into(),
                grade: "A".into(),
                quantity: 1,
                exception_reason: "测试".into(),
                photos: vec![photo()],
            })
            .unwrap();
        }
        db.complete_carton(completed_id).unwrap();
        let resource_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .to_path_buf();
        let files = export_batch(&db, batch_id, root.clone(), resource_dir).unwrap();
        let seal = reader::xlsx::read(Path::new(&files[0])).unwrap();
        assert!(seal.get_sheet_by_name("001").is_some());
        assert!(seal.get_sheet_by_name("002").is_none());
        assert_eq!(seal.get_sheet_by_name("001").unwrap().get_value("G4"), "");
        let report = reader::xlsx::read(Path::new(&files[1])).unwrap();
        let grade_a = report.get_sheet_by_name("A 良品").unwrap();
        assert_eq!(grade_a.get_value("C2"), "DONE");
        assert_ne!(grade_a.get_value("C3"), "NOT-DONE");
    }

    #[test]
    fn batch_export_creates_two_files_for_each_brand() {
        let root = std::env::temp_dir().join(format!("clothes-qa-export-brands-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let mut db = Database::open(root.join("test.db"), root.join("photos")).unwrap();
        let batch_id = db.create_batch(BatchInput {
            batch_no: "MULTI-BRAND".into(), inspection_date: "2026-09-18".into(),
        }).unwrap();
        for (name, carton_no) in [("始祖鸟", "001"), ("加拿大鹅", "001")] {
            let brand_id = db.create_brand(batch_id, name.into()).unwrap();
            let carton_id = db.create_carton_in_brand(batch_id, brand_id, carton_no.into()).unwrap();
            db.create_record(RecordInput {
                batch_id, carton_id, barcode: format!("{name}-UPC"), grade: "A".into(),
                quantity: 1, exception_reason: "吊牌无价格".into(), photos: vec![],
            }).unwrap();
            db.complete_carton(carton_id).unwrap();
        }
        let resource_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf();
        let files = export_batch(&db, batch_id, root.clone(), resource_dir).unwrap();
        assert_eq!(files.len(), 4);
        assert!(files.iter().any(|path| path.contains("始祖鸟")));
        assert!(files.iter().any(|path| path.contains("加拿大鹅")));
    }
}

fn find_template(resource_dir: &Path, name: &str) -> Result<PathBuf> {
    let candidates = [
        resource_dir.join(name),
        resource_dir.join("_up_").join(name),
        std::env::current_dir()?.join(name),
    ];
    candidates
        .into_iter()
        .find(|p| p.exists())
        .with_context(|| format!("Export template not found: {name}"))
}

fn export_seal(db: &Database, batch_id: i64, brand_id: i64, template: &Path, out: &Path) -> Result<()> {
    let mut book = reader::xlsx::read(template)?;
    let d_template = book
        .get_sheet(&0)
        .cloned()
        .context("The packing-list template has no worksheet to copy")?;
    let cartons: Vec<_> = db
        .list_brand_cartons(batch_id, brand_id)?
        .into_iter()
        .filter(|carton| carton.status == "completed")
        .collect();
    let sheet_count = book.get_sheet_count();
    if cartons.len() > sheet_count {
        let template_sheet = book
            .get_sheet(&0)
            .cloned()
            .context("The packing-list template has no worksheet to copy")?;
        for index in sheet_count..cartons.len() {
            let mut sheet = template_sheet.clone();
            sheet.set_name(format!("__AUTO_{}", index + 1));
            book.add_sheet(sheet)
                .map_err(|error| anyhow::anyhow!("Unable to add a packing-list worksheet: {error}"))?;
        }
    }
    let original_names: Vec<String> = book
        .get_sheet_collection()
        .iter()
        .map(|s| s.get_name().to_string())
        .collect();
    for (index, carton) in cartons.iter().enumerate() {
        let old = &original_names[index];
        let sheet = book
            .get_sheet_by_name_mut(old)
            .context("Unable to read the packing-list worksheet")?;
        sheet.set_name(&carton.carton_no);
        let body_styles = ['A', 'B', 'C', 'D', 'E', 'F', 'G']
            .iter()
            .map(|column| sheet.get_cell(format!("{column}3")).unwrap().get_style().clone())
            .collect::<Vec<_>>();
        let total_styles = ['A', 'B', 'C', 'D', 'E', 'F', 'G']
            .iter()
            .map(|column| sheet.get_cell(format!("{column}19")).unwrap().get_style().clone())
            .collect::<Vec<_>>();
        sheet
            .get_merge_cells_mut()
            .retain(|range| range.get_range() == "A1:G1");
        let last_template_row = sheet.get_highest_row().max(34);
        for row in 3..=last_template_row {
            for col in ['A', 'B', 'C', 'D', 'E', 'F', 'G'] {
                sheet.get_cell_mut(format!("{col}{row}")).set_value("");
            }
        }
        let records = db.list_records(batch_id, Some(carton.id))?;
        let kept: Vec<_> = records.iter().filter(|r| r.grade != "C").collect();
        let mut emitted = 0usize;
        for r in &kept {
            for _ in 0..r.quantity {
                emitted += 1;
                let row = emitted + 2;
                sheet
                    .get_row_dimension_mut(&(row as u32))
                    .set_height(24.0)
                    .set_hidden(false);
                for (index, column) in ['A', 'B', 'C', 'D', 'E', 'F', 'G'].iter().enumerate() {
                    sheet
                        .get_cell_mut(format!("{column}{row}"))
                        .set_style(body_styles[index].clone());
                }
                sheet.get_cell_mut(format!("A{row}")).set_value_number(emitted as f64);
                sheet.get_cell_mut(format!("B{row}")).set_value("");
                sheet
                    .get_cell_mut(format!("C{row}"))
                    .set_value_string(&carton.carton_no)
                    .get_style_mut()
                    .get_number_format_mut()
                    .set_format_code(umya_spreadsheet::NumberingFormat::FORMAT_TEXT);
                sheet
                    .get_cell_mut(format!("D{row}"))
                    .set_value_string(&r.barcode)
                    .get_style_mut()
                    .get_number_format_mut()
                    .set_format_code(umya_spreadsheet::NumberingFormat::FORMAT_TEXT);
                sheet.get_cell_mut(format!("E{row}")).set_value_number(1f64);
                sheet.get_cell_mut(format!("F{row}")).set_value(&r.grade);
                sheet
                    .get_cell_mut(format!("G{row}"))
                    .set_value(&r.exception_reason)
                    .get_style_mut()
                    .get_alignment_mut()
                    .set_wrap_text(true);
            }
        }
        let total_row = emitted + 3;
        for (index, column) in ['A', 'B', 'C', 'D', 'E', 'F', 'G'].iter().enumerate() {
            sheet
                .get_cell_mut(format!("{column}{total_row}"))
                .set_style(total_styles[index].clone());
        }
        sheet.add_merge_cells(format!("A{total_row}:B{total_row}"));
        sheet
            .get_cell_mut(format!("A{total_row}"))
            .set_value("小计Total");
        sheet
            .get_cell_mut(format!("E{total_row}"))
            .set_value_number(emitted as f64);
        if carton.grade_c > 0 {
            sheet
                .get_cell_mut(format!("G{total_row}"))
                .set_value(format!(
                    "原箱共{}件，取出{}件C",
                    carton.reference_qty.unwrap_or(carton.inspected_qty),
                    carton.grade_c
                ))
                .get_style_mut()
                .get_alignment_mut()
                .set_wrap_text(true);
        }
        sheet
            .get_row_dimension_mut(&(total_row as u32))
            .set_height(63.0)
            .set_hidden(false);
        for row in (total_row + 1)..=34.max(total_row + 1) {
            sheet.get_row_dimension_mut(&(row as u32)).set_hidden(true);
        }
    }
    for name in original_names.into_iter().skip(cartons.len()) {
        let _ = book.remove_sheet_by_name(&name);
    }
    // Start from the untouched template so a carton sheet's previous subtotal,
    // merged cells, and hidden rows cannot leave gaps in the consolidated C sheet.
    let mut d_sheet = d_template;
    d_sheet.set_name("C");
    d_sheet.get_merge_cells_mut().retain(|range| range.get_range() == "A1:G1");
    let styles = ['A','B','C','D','E','F','G'].iter().map(|c| d_sheet.get_cell(format!("{c}3")).unwrap().get_style().clone()).collect::<Vec<_>>();
    let totals = ['A','B','C','D','E','F','G'].iter().map(|c| d_sheet.get_cell(format!("{c}19")).unwrap().get_style().clone()).collect::<Vec<_>>();
    let last_template_row = d_sheet.get_highest_row().max(34);
    for row in 3..=last_template_row {
        d_sheet.get_row_dimension_mut(&(row as u32)).set_hidden(false);
        for col in ['A','B','C','D','E','F','G'] { d_sheet.get_cell_mut(format!("{col}{row}")).set_value(""); }
    }
    let mut emitted = 0usize;
    for carton in &cartons { for r in db.list_records(batch_id, Some(carton.id))?.into_iter().filter(|r| r.grade == "C") { for _ in 0..r.quantity {
        emitted += 1; let row = emitted + 2;
        d_sheet.get_row_dimension_mut(&(row as u32)).set_height(24.0).set_hidden(false);
        for (i,col) in ['A','B','C','D','E','F','G'].iter().enumerate() { d_sheet.get_cell_mut(format!("{col}{row}")).set_style(styles[i].clone()); }
        d_sheet.get_cell_mut(format!("A{row}")).set_value_number(emitted as f64);
        d_sheet.get_cell_mut(format!("C{row}")).set_value_string(&carton.carton_no).get_style_mut().get_number_format_mut().set_format_code(umya_spreadsheet::NumberingFormat::FORMAT_TEXT);
        d_sheet.get_cell_mut(format!("D{row}")).set_value_string(&r.barcode).get_style_mut().get_number_format_mut().set_format_code(umya_spreadsheet::NumberingFormat::FORMAT_TEXT);
        d_sheet.get_cell_mut(format!("E{row}")).set_value_number(1.0); d_sheet.get_cell_mut(format!("F{row}")).set_value("C"); d_sheet.get_cell_mut(format!("G{row}")).set_value(&r.exception_reason);
    } } }
    let total_row = emitted + 3;
    for (i,col) in ['A','B','C','D','E','F','G'].iter().enumerate() { d_sheet.get_cell_mut(format!("{col}{total_row}")).set_style(totals[i].clone()); }
    d_sheet.add_merge_cells(format!("A{total_row}:B{total_row}")); d_sheet.get_cell_mut(format!("A{total_row}")).set_value("小计Total"); d_sheet.get_cell_mut(format!("E{total_row}")).set_value_number(emitted as f64);
    d_sheet.get_row_dimension_mut(&(total_row as u32)).set_height(63.0).set_hidden(false);
    for row in ((total_row + 1) as u32)..=last_template_row.max((total_row + 1) as u32) {
        d_sheet.get_row_dimension_mut(&row).set_hidden(true);
    }
    book.add_sheet(d_sheet).map_err(|e| anyhow::anyhow!("Unable to add C worksheet: {e}"))?;
    writer::xlsx::write(&book, out)?;
    Ok(())
}

fn export_report(db: &Database, batch_id: i64, brand_id: i64, template: &Path, out: &Path) -> Result<()> {
    let mut book = reader::xlsx::read(template)?;
    let _ = book.remove_sheet_by_name("质检报告");
    let completed_carton_ids: HashSet<_> = db
        .list_brand_cartons(batch_id, brand_id)?
        .into_iter()
        .filter(|carton| carton.status == "completed")
        .map(|carton| carton.id)
        .collect();
    let records: Vec<_> = db
        .list_records(batch_id, None)?
        .into_iter()
        .filter(|record| completed_carton_ids.contains(&record.carton_id))
        .collect();
    for (template_name, output_name, grade) in [
        ("A 良品", "A 良品", "A"),
        ("B 可增值", "B 可修", "B"),
        ("C 可修復", "C 不可修", "C"),
        ("D 不可修復", "D 可增值", "D"),
    ] {
        if let Some(s) = book.get_sheet_by_name_mut(template_name) {
            s.remove_column("H", &2);
            let body_styles = ['A', 'B', 'C', 'D', 'E', 'F']
                .iter()
                .map(|column| {
                    s.get_cell(format!("{column}2"))
                        .map(|cell| cell.get_style().clone())
                        .unwrap_or_default()
                })
                .collect::<Vec<_>>();
            let last_template_row = s.get_highest_row().max(2);
            for row in 2..=last_template_row {
                for col in ['A', 'B', 'C', 'D', 'E', 'F'] {
                    s.get_cell_mut(format!("{col}{row}")).set_value("");
                }
            }
            let mut emitted = 0usize;
            for r in records.iter().filter(|r| r.grade == grade) {
                for _ in 0..r.quantity {
                    emitted += 1;
                    let row = emitted + 1;
                    for (index, column) in ['A', 'B', 'C', 'D', 'E', 'F'].iter().enumerate() {
                        s.get_cell_mut(format!("{column}{row}"))
                            .set_style(body_styles[index].clone());
                    }
                    s.get_cell_mut(format!("A{row}")).set_value("");
                    s.get_cell_mut(format!("B{row}"))
                        .set_value_string(&r.carton_no)
                        .get_style_mut()
                        .get_number_format_mut()
                        .set_format_code(umya_spreadsheet::NumberingFormat::FORMAT_TEXT);
                    s.get_cell_mut(format!("C{row}"))
                        .set_value_string(&r.barcode)
                        .get_style_mut()
                        .get_number_format_mut()
                        .set_format_code(umya_spreadsheet::NumberingFormat::FORMAT_TEXT);
                    s.get_cell_mut(format!("D{row}")).set_value_number(1.0);
                    s.get_cell_mut(format!("E{row}")).set_value(&r.grade);
                    s.get_cell_mut(format!("F{row}")).set_value(&r.exception_reason);
                }
            }
            s.set_name(output_name);
        }
    }
    if let Some(s) = book.get_sheet_by_name_mut("瑕疵照片 Sample") {
        let body_styles = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']
            .iter()
            .map(|column| {
                s.get_cell(format!("{column}2"))
                    .map(|cell| cell.get_style().clone())
                    .unwrap_or_default()
            })
            .collect::<Vec<_>>();
        let last_template_row = s.get_highest_row().max(2);
        for row in 2..=last_template_row {
            for col in ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] {
                s.get_cell_mut(format!("{col}{row}")).set_value("");
            }
        }
        let mut emitted = 0usize;
        for col in ["G", "H", "I"] {
            s.get_column_dimension_mut(col).set_width(PHOTO_COLUMN_WIDTH);
        }
        for source in &records {
            let photos = db.photos_for_record(source.id)?;
            // A 级没有图片时仍不进入瑕疵照片表；如果用户主动上传了图片，则必须导出。
            if source.grade == "A" && photos.is_empty() {
                continue;
            }
            let seal_sequence = if source.quantity > 1 || source.grade == "C" {
                "N/A".to_string()
            } else {
                let previous: i64 = records
                    .iter()
                    .filter(|record| {
                        record.carton_id == source.carton_id
                            && record.grade != "C"
                            && record.id < source.id
                    })
                    .map(|record| record.quantity)
                    .sum();
                (previous + 1).to_string()
            };
            let copies = if matches!(source.grade.as_str(), "A" | "D") { 1 } else { source.quantity };
            for _ in 0..copies {
                emitted += 1;
                let row = emitted + 1;
                s.get_row_dimension_mut(&(row as u32)).set_height(PHOTO_ROW_HEIGHT_POINTS);
                for (index, column) in
                    ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']
                        .iter()
                        .enumerate()
                {
                    s.get_cell_mut(format!("{column}{row}"))
                        .set_style(body_styles[index].clone());
                }
                s.get_cell_mut(format!("A{row}")).set_value(&source.exception_reason);
                s.get_cell_mut(format!("B{row}")).set_value(&source.grade);
                s.get_cell_mut(format!("C{row}")).set_value_number(if matches!(source.grade.as_str(), "A" | "D") { source.quantity as f64 } else { 1.0 });
                s.get_cell_mut(format!("D{row}"))
                    .set_value_string(&source.carton_no)
                    .get_style_mut()
                    .get_number_format_mut()
                    .set_format_code(umya_spreadsheet::NumberingFormat::FORMAT_TEXT);
                s.get_cell_mut(format!("E{row}"))
                    .set_value_string(&source.barcode)
                    .get_style_mut()
                    .get_number_format_mut()
                    .set_format_code(umya_spreadsheet::NumberingFormat::FORMAT_TEXT);
                s.get_cell_mut(format!("F{row}"))
                    .set_value(&seal_sequence);
                s.get_cell_mut(format!("J{row}")).set_value_number(source.id as f64);
                for photo in &photos {
                    let col = match photo.photo_order { 1 => 'G', 2 => 'H', _ => 'I' };
                    add_cell_fitted_image(s, &photo.file_path, col, row)?;
                }
            }
        }
    }
    // 删除“质检报告”后，模板原有打印区域仍保留旧的 localSheetId，
    // 且其公式本身包含 #REF!。这些失效定义会触发 Excel 的文件修复提示。
    book.get_defined_names_mut().clear();
    for sheet in book.get_sheet_collection_mut() {
        sheet.get_defined_names_mut().clear();
    }
    writer::xlsx::write(&book, out)?;
    Ok(())
}

fn add_cell_fitted_image(
    sheet: &mut umya_spreadsheet::Worksheet,
    path: &str,
    column: char,
    row: usize,
) -> Result<()> {
    let source = imagesize::size(path)
        .with_context(|| format!("无法读取图片尺寸：{path}"))?;
    let available_width = PHOTO_CELL_WIDTH_PX - PHOTO_PADDING_PX * 2.0;
    let available_height = PHOTO_CELL_HEIGHT_PX - PHOTO_PADDING_PX * 2.0;
    let scale = (available_width / source.width as f64)
        .min(available_height / source.height as f64);
    let width = source.width as f64 * scale;
    let height = source.height as f64 * scale;
    let left = (PHOTO_CELL_WIDTH_PX - width) / 2.0;
    let top = (PHOTO_CELL_HEIGHT_PX - height) / 2.0;

    let mut from_marker = MarkerType::default();
    from_marker.set_coordinate(format!("{column}{row}"));
    from_marker
        .set_col_off((left * EMU_PER_PIXEL).round() as i32)
        .set_row_off((top * EMU_PER_PIXEL).round() as i32);

    let mut image = Image::default();
    image.new_image(path, from_marker.clone());
    let picture = image
        .get_one_cell_anchor()
        .and_then(|anchor| anchor.get_picture())
        .cloned()
        .context("无法创建 Excel 图片对象")?;

    let mut to_marker = MarkerType::default();
    to_marker.set_coordinate(format!("{column}{row}"));
    to_marker
        .set_col_off(((left + width) * EMU_PER_PIXEL).round() as i32)
        .set_row_off(((top + height) * EMU_PER_PIXEL).round() as i32);

    let mut anchor = TwoCellAnchor::default();
    anchor
        .set_edit_as(EditAsValues::TwoCell)
        .set_from_marker(from_marker)
        .set_to_marker(to_marker)
        .set_picture(picture);
    image.remove_one_cell_anchor().set_two_cell_anchor(anchor);
    sheet.add_image(image);
    Ok(())
}
