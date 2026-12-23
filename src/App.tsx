import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readImage, writeText } from "@tauri-apps/plugin-clipboard-manager";
import type {
  Batch,
  Brand,
  Carton,
  CartonProduct,
  Grade,
  PhotoInput,
  RecordRow,
} from "./types";
import "./features.css";

const gradeNames: Record<Grade, string> = {
  A: "良品",
  B: "可修",
  C: "不可修",
  D: "可增值",
};
const gradeDisplayOrder: Grade[] = ["A", "D", "B", "C"];

const emptyBatch = {
  batchNo: `QA-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}`,
  inspectionDate: new Date().toISOString().slice(0, 10),
};

function BrandLabel({ brand }: { brand: Brand }) {
  return (
    <>
      {brand.name} : <span className="brand-unit-count">{brand.totalUnits.toLocaleString("en-US")}</span>
      {brand.missingTotalUnitsCount > 0 && (
        <small className="brand-unit-missing" title={`未完成箱中有 ${brand.missingTotalUnitsCount} 条商品数据未填写总数量，当前仅合计已知数量；已完成箱按实际质检数量合计`}>
          （部分数量缺失）
        </small>
      )}
    </>
  );
}

function App() {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [brand, setBrand] = useState<Brand | null>(null);
  const [cartons, setCartons] = useState<Carton[]>([]);
  const [carton, setCarton] = useState<Carton | null>(null);
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [products, setProducts] = useState<CartonProduct[]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [showBatch, setShowBatch] = useState(false);
  const [showBrand, setShowBrand] = useState(false);
  const [renameBrandTarget, setRenameBrandTarget] = useState<Brand | null>(null);
  const [deleteBrandTarget, setDeleteBrandTarget] = useState<Brand | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [deleteMode, setDeleteMode] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Batch | null>(null);
  const [cartonMenu, setCartonMenu] = useState<{
    carton: Carton;
    x: number;
    y: number;
  } | null>(null);
  const [cartonAction, setCartonAction] = useState<{
    carton: Carton;
    type: "rename" | "delete";
  } | null>(null);
  const [cartonPage, setCartonPage] = useState(1);
  const cartonPageSize = 70;
  const cartonPageCount = Math.max(
    1,
    Math.ceil(cartons.length / cartonPageSize),
  );
  const visibleCartons = cartons.slice(
    (cartonPage - 1) * cartonPageSize,
    cartonPage * cartonPageSize,
  );

  const showError = (e: unknown) => setMessage(String(e));
  const refreshBatches = async () => setBatches(await api.listBatches());
  const refreshBatch = async (selected = batch) => {
    if (!selected) return;
    const [nextBrands, cs] = await Promise.all([
      api.listBrands(selected.id),
      api.listCartons(selected.id, brand?.id),
    ]);
    setBrands(nextBrands);
    setCartons(cs);
    const current = carton
      ? (cs.find((c) => c.id === carton.id) ?? null)
      : null;
    setCarton(current);
    if (!current) {
      setRecords([]);
      setProducts([]);
      return;
    }
    const [nextRecords, nextProducts] = await Promise.all([
      api.listRecords(selected.id, current.id),
      api.listCartonProducts(current.id),
    ]);
    setRecords(nextRecords);
    setProducts(nextProducts);
  };
  useEffect(() => {
    refreshBatches()
      .catch(showError)
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    if (batch) refreshBatch(batch).catch(showError);
  }, [batch?.id]);
  useEffect(() => {
    setCartonPage(1);
  }, [batch?.id, brand?.id]);
  useEffect(() => {
    if (cartonPage > cartonPageCount) setCartonPage(cartonPageCount);
  }, [cartonPage, cartonPageCount]);
  useEffect(() => {
    const close = () => setCartonMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  if (!batch)
    return (
      <div className="app">
        <header>
          <div>
            <h1>服装质检</h1>
            <p>离线质检与 Excel 导出</p>
          </div>
          <div className="header-actions">
            <button
              className={deleteMode ? "danger active-delete" : ""}
              onClick={() => setDeleteMode((value) => !value)}
            >
              {deleteMode ? "完成" : "清空批次"}
            </button>
            <button className="primary" onClick={() => setShowBatch(true)}>
              新建批次
            </button>
          </div>
        </header>
        {message && <Notice text={message} close={() => setMessage("")} />}
        <main className="batch-grid">
          {loading ? (
            <div className="empty">正在读取本地数据…</div>
          ) : (
            <>
              {batches.map((b) => (
                <div className="batch-card-wrap" key={b.id}>
                  <button
                    className="batch-card"
                    onClick={() => {
                      if (!deleteMode) setBatch(b);
                    }}
                  >
                    <strong>{b.batchNo}</strong>
                    <span>{b.inspectionDate}</span>
                  </button>
                  {deleteMode && (
                    <button
                      className="batch-delete-x"
                      title={`删除批次 ${b.batchNo}`}
                      aria-label={`删除批次 ${b.batchNo}`}
                      onClick={() => setDeleteTarget(b)}
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
              {!batches.length && (
                <div className="empty">暂无质检批次，请先新建批次。</div>
              )}
            </>
          )}
        </main>
        {showBatch && (
          <BatchDialog
            close={() => setShowBatch(false)}
            save={async (input) => {
              await api.createBatch(input);
              setShowBatch(false);
              await refreshBatches();
            }}
          />
        )}
        {deleteTarget && (
          <DeleteBatchDialog
            batch={deleteTarget}
            close={() => setDeleteTarget(null)}
            remove={async () => {
              await api.deleteBatch(deleteTarget.id);
              setDeleteTarget(null);
              await refreshBatches();
              setMessage(`批次 ${deleteTarget.batchNo} 已删除`);
            }}
          />
        )}
      </div>
    );

  if (!brand)
    return (
      <div className="app">
        <header>
          <div>
            <button className="back" onClick={() => { setBatch(null); setBrands([]); setCartons([]); }}>
              ← 批次列表
            </button>
            <h1>{batch.batchNo}</h1>
            <p>{batch.inspectionDate} · {brands.length} 个品牌</p>
          </div>
          <div className="header-actions">
            <button onClick={async () => { setCartons(await api.listCartons(batch.id)); setShowReport(true); }}>查看报表</button>
            <button onClick={() => exportData(batch.id).catch(showError)}>导出全部 Excel</button>
            <button className="primary" onClick={() => setShowBrand(true)}>新建品牌</button>
          </div>
        </header>
        {message && <Notice text={message} close={() => setMessage("")} />}
        <main className="brand-grid">
          {brands.map((item) => (
            <div className="brand-card" key={item.id}>
              <button className="brand-card-main" onClick={async () => {
                setBrand(item);
                setCarton(null);
                setRecords([]);
                setProducts([]);
                setCartons(await api.listCartons(batch.id, item.id));
              }}>
                <strong><BrandLabel brand={item} /></strong>
                <span>{item.cartonCount} 箱 · 已完成 {item.completedCount} 箱</span>
              </button>
              <div className="brand-card-actions">
                <button onClick={() => setRenameBrandTarget(item)}>改名</button>
                <button className="danger" onClick={() => setDeleteBrandTarget(item)}>删除</button>
              </div>
            </div>
          ))}
          {!brands.length && <div className="empty">暂无品牌，请先新建品牌。</div>}
        </main>
        {showBrand && <NameDialog title="新建品牌" close={() => setShowBrand(false)} save={async (name) => {
          await api.createBrand(batch.id, name);
          setShowBrand(false);
          await refreshBatch(batch);
        }} />}
        {renameBrandTarget && <NameDialog
          title="修改品牌名称"
          initialName={renameBrandTarget.name}
          close={() => setRenameBrandTarget(null)}
          save={async (name) => {
            if (name !== renameBrandTarget.name) {
              await api.renameBrand(renameBrandTarget.id, name);
              setMessage(`品牌已修改为 ${name}`);
            }
            setRenameBrandTarget(null);
            await refreshBatch(batch);
          }}
        />}
        {deleteBrandTarget && <DeleteBrandDialog
          brand={deleteBrandTarget}
          close={() => setDeleteBrandTarget(null)}
          remove={async () => {
            await api.deleteBrand(deleteBrandTarget.id);
            setDeleteBrandTarget(null);
            setMessage(`品牌 ${deleteBrandTarget.name} 已删除`);
            await refreshBatch(batch);
          }}
        />}
        {showReport && <ReportDialog batch={batch} cartons={cartons} close={() => setShowReport(false)} />}
      </div>
    );

  return (
    <div className="app">
      <header>
        <div>
          <button
            className="back"
            onClick={() => {
              setBrand(null);
              setCarton(null);
              setCartons([]);
              api.listCartons(batch.id).then(setCartons).catch(showError);
              setProducts([]);
            }}
          >
            ← {batch.batchNo} 品牌列表
          </button>
          <h1>{brand.name}</h1>
          <p>{batch.batchNo} · {batch.inspectionDate}</p>
        </div>
        <div className="header-actions">
          <button onClick={() => setShowReport(true)}>查看报表</button>
          <button
            onClick={async () => {
              const path = await save({
                defaultPath: "p.xlsx",
                filters: [{ name: "Excel 文件", extensions: ["xlsx"] }],
                title: "保存 p.xlsx 导入模板",
              });
              if (!path) return;
              try {
                const savedPath = await api.exportCartonTemplate(path);
                setMessage(`模板已导出：${savedPath}`);
              } catch (e) {
                showError(e);
              }
            }}
          >
            导出模板
          </button>
          <button
            onClick={async () => {
              const path = await open({
                multiple: false,
                filters: [{ name: "p.xlsx 格式", extensions: ["xlsx"] }],
                title: "从 p.xlsx 导入箱号和 UPC 信息",
              });
              if (!path) return;
              try {
                const result = await api.importCartons(batch.id, brand.id, path);
                await refreshBatch(batch);
                setMessage(
                  `已导入 ${result.imported} 个新箱号、${result.products} 个 UPC，跳过 ${result.skipped} 个已有箱号`,
                );
              } catch (e) {
                showError(e);
              }
            }}
          >
            导入箱号
          </button>
          <button onClick={() => exportData(batch.id, brand.id).catch(showError)}>
            导出 Excel
          </button>
          <button
            className="danger"
            disabled={cartons.every((item) => item.status === "completed" || item.inspectedQty > 0)}
            onClick={async () => {
              const emptyCount = cartons.filter(
                (item) => item.status !== "completed" && item.inspectedQty === 0,
              ).length;
              if (emptyCount === 0) {
                setMessage("没有可删除的空箱");
                return;
              }
              if (hasUnsavedChanges) {
                setMessage("当前箱号有未保存的录入内容，请先保存或取消后再删除空箱");
                return;
              }
              if (!confirm(`将删除当前品牌中 ${emptyCount} 个未完成且没有质检记录的空箱，已完成箱和有质检记录的箱会保留。此操作无法撤销，是否继续？`)) return;
              try {
                const deleted = await api.deleteEmptyCartons(batch.id, brand.id);
                await refreshBatch(batch);
                setMessage(deleted > 0 ? `已删除 ${deleted} 个空箱` : "没有可删除的空箱");
              } catch (error) {
                showError(error);
              }
            }}
          >
            删除所有的空箱
          </button>
          <button
            className="primary"
            onClick={() =>
              (
                document.getElementById("new-carton") as HTMLDialogElement
              )?.showModal()
            }
          >
            添加箱号
          </button>
        </div>
      </header>
      <nav className="brand-tabs" aria-label="批次内品牌切换">
        {brands.map((item) => (
          <button
            key={item.id}
            className={item.id === brand.id ? "active" : ""}
            aria-current={item.id === brand.id ? "page" : undefined}
            onClick={async () => {
              if (item.id === brand.id) return;
              if (hasUnsavedChanges && !confirm("当前箱号有尚未保存的录入内容，切换品牌后这些内容将丢失，是否继续？")) return;
              try {
                const nextCartons = await api.listCartons(batch.id, item.id);
                setBrand(item);
                setCartons(nextCartons);
                setCarton(null);
                setRecords([]);
                setProducts([]);
                setHasUnsavedChanges(false);
              } catch (error) {
                showError(error);
              }
            }}
          >
            <BrandLabel brand={item} />
          </button>
        ))}
      </nav>
      {message && <Notice text={message} close={() => setMessage("")} />}
      <div className="workspace">
        <aside className="carton-sidebar">
          <h2>箱号</h2>
          <div className="carton-grid">
            {visibleCartons.map((c) => (
              <button
                key={c.id}
                title={`箱号 ${c.cartonNo}${c.inspectedQty > 0 ? ` · 已录入 ${c.inspectedQty}` : " · 未录入"}${c.status === "completed" ? " · 已完成" : ""}`}
                aria-label={`箱号 ${c.cartonNo}`}
                className={`carton-square ${c.inspectedQty > 0 ? "has-records" : "empty-carton"} ${carton?.id === c.id ? "active" : ""}`}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setCartonMenu({
                    carton: c,
                    x: event.clientX,
                    y: event.clientY,
                  });
                }}
                onClick={async () => {
                  setRecords([]);
                  setProducts([]);
                  setCarton(c);
                  const [nextRecords, nextProducts] = await Promise.all([
                    api.listRecords(batch.id, c.id),
                    api.listCartonProducts(c.id),
                  ]);
                  setRecords(nextRecords);
                  setProducts(nextProducts);
                }}
              >
                <span>{c.cartonNo}</span>
                {c.status === "completed" && <i aria-hidden="true">✓</i>}
              </button>
            ))}
          </div>
          {!cartons.length && <p className="carton-empty">暂无箱号</p>}
          {cartonPageCount > 1 && (
            <nav className="carton-pagination" aria-label="箱号分页">
              <button
                disabled={cartonPage === 1}
                onClick={() => setCartonPage((page) => page - 1)}
              >
                ‹
              </button>
              <span>
                {cartonPage} / {cartonPageCount}
              </span>
              <button
                disabled={cartonPage === cartonPageCount}
                onClick={() => setCartonPage((page) => page + 1)}
              >
                ›
              </button>
            </nav>
          )}
        </aside>
        <main className="content">
          {carton ? (
            <CartonView
              batch={batch}
              carton={carton}
              products={products}
              records={records}
              refresh={() => refreshBatch()}
              notify={setMessage}
              onDirtyChange={setHasUnsavedChanges}
            />
          ) : (
            <div className="empty">请从左侧选择箱号开始质检。</div>
          )}
        </main>
      </div>
      <CartonDialog batchId={batch.id} brandId={brand.id} saved={() => refreshBatch()} />
      {showReport && (
        <ReportDialog
          batch={batch}
          brand={brand}
          cartons={cartons}
          close={() => setShowReport(false)}
        />
      )}
      {cartonMenu && (
        <div
          className="context-menu"
          style={{ left: cartonMenu.x, top: cartonMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            onClick={() => {
              setCartonAction({ carton: cartonMenu.carton, type: "rename" });
              setCartonMenu(null);
            }}
          >
            修改箱号
          </button>
          <button
            className="danger"
            onClick={() => {
              setCartonAction({ carton: cartonMenu.carton, type: "delete" });
              setCartonMenu(null);
            }}
          >
            删除该箱
          </button>
        </div>
      )}
      {cartonAction && (
        <CartonActionDialog
          action={cartonAction}
          close={() => setCartonAction(null)}
          save={async (value) => {
            if (cartonAction.type === "rename") {
              await api.renameCarton(cartonAction.carton.id, value);
              setMessage(`箱号已修改为 ${value}`);
            } else {
              await api.deleteCarton(cartonAction.carton.id);
              if (carton?.id === cartonAction.carton.id) {
                setCarton(null);
                setRecords([]);
                setProducts([]);
              }
              setMessage(`箱号 ${cartonAction.carton.cartonNo} 已删除`);
            }
            setCartonAction(null);
            await refreshBatch(batch);
          }}
        />
      )}
    </div>
  );
}

type DraftRow = {
  id: number;
  recordId?: number;
  barcode: string;
  quantity: number;
  exceptionReason: string;
  photos: PhotoInput[];
};
const defaultReason = (grade: Grade) =>
  grade === "A" ? "吊牌无价格" : grade === "D" ? "吊牌有价格" : "";
const newDraft = (grade: Grade): DraftRow => ({
  id: Date.now() + Math.random(),
  barcode: "",
  quantity: 1,
  exceptionReason: defaultReason(grade),
  photos: [],
});
const emptyDrafts = (): Record<Grade, DraftRow[]> => ({
  A: [newDraft("A")],
  B: [newDraft("B")],
  C: [newDraft("C")],
  D: [newDraft("D")],
});

function CartonView({
  batch,
  carton,
  products,
  records,
  refresh,
  notify,
  onDirtyChange,
}: {
  batch: Batch;
  carton: Carton;
  products: CartonProduct[];
  records: RecordRow[];
  refresh: () => Promise<void>;
  notify: (v: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [drafts, setDrafts] = useState<Record<Grade, DraftRow[]>>(emptyDrafts);
  const [editingExisting, setEditingExisting] = useState(false);
  const [selectedUpc, setSelectedUpc] = useState<string | null>(null);
  const [inspectorDraft, setInspectorDraft] = useState(carton.inspector);
  const [isDirty, setIsDirty] = useState(false);
  const soleBarcode = useMemo(() => {
    const unique = [...new Set(products.map((product) => product.upc.trim()).filter(Boolean))];
    return unique.length === 1 ? unique[0] : "";
  }, [products]);
  const stats = useMemo(
    () => [
      ["A", carton.gradeA],
      ["D", carton.gradeD],
      ["B", carton.gradeB],
      ["C", carton.gradeC],
    ],
    [carton],
  );
  useEffect(() => setSelectedUpc(null), [carton.id]);
  useEffect(() => {
    setDrafts(emptyDrafts());
    setEditingExisting(false);
    setIsDirty(false);
  }, [carton.id]);
  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);
  useEffect(() => setInspectorDraft(carton.inspector), [
    carton.id,
    carton.inspector,
  ]);
  const selectedProduct =
    products.find((product) => product.upc === selectedUpc) ?? null;
  const visibleRecords = selectedUpc
    ? records.filter((record) => record.barcode === selectedUpc)
    : records;
  const update = (grade: Grade, id: number, patch: Partial<DraftRow>) => {
    setIsDirty(true);
    setDrafts((v) => ({
      ...v,
      [grade]: v[grade].map((row) =>
        row.id === id ? { ...row, ...patch } : row,
      ),
    }));
  };
  const add = (grade: Grade, count: number) => {
    setIsDirty(true);
    setDrafts((v) => ({
      ...v,
      [grade]: [
        ...v[grade],
        ...Array.from({ length: count }, () => newDraft(grade)),
      ],
    }));
  };
  const remove = (grade: Grade, id: number) => {
    setIsDirty(true);
    setDrafts((v) => ({
      ...v,
      [grade]:
        v[grade].length === 1
          ? [newDraft(grade)]
          : v[grade].filter((row) => row.id !== id),
    }));
  };
  const addPhotoInputs = (grade: Grade, id: number, photos: PhotoInput[]) =>
    setDrafts((current) => {
      const row = current[grade].find((r) => r.id === id);
      if (!row) return current;
      if (row.photos.length + photos.length > 3) {
        notify("每条记录最多添加 3 张图片");
        return current;
      }
      setIsDirty(true);
      return {
        ...current,
        [grade]: current[grade].map((item) =>
          item.id === id
            ? {
                ...item,
                barcode: item.barcode.trim() ? item.barcode : soleBarcode,
                photos: [...item.photos, ...photos],
              }
            : item,
        ),
      };
    });
  const addPhotos = async (grade: Grade, id: number, files: File[]) => {
    if (!files.length || files.some((file) => file.size === 0)) {
      notify("图片内容为空，请重新复制或选择图片");
      return;
    }
    const valid = files.filter((f) =>
      ["image/jpeg", "image/png"].includes(f.type),
    );
    if (valid.length !== files.length) {
      notify("仅支持 JPG、JPEG 和 PNG 图片");
      return;
    }
    try {
      const photos = await Promise.all(
        valid.map(async (f) => {
          const dataBase64 = (await fileData(f)).split(",")[1] ?? "";
          if (!dataBase64) throw new Error(`图片 ${f.name} 没有可读取的内容`);
          return { name: f.name, dataBase64 };
        }),
      );
      addPhotoInputs(grade, id, photos);
    } catch (error) {
      notify(String(error));
    }
  };
  const active = gradeDisplayOrder.flatMap((grade) =>
    drafts[grade]
      .filter((r) => r.barcode.trim())
      .map((row) => ({ grade, row })),
  );
  const beginEdit = async () => {
    try {
      const photoGroups = await Promise.all(
        records.map((record) => api.listRecordPhotos(record.id)),
      );
      const grouped = Object.fromEntries(
        gradeDisplayOrder.map((grade) => {
        const rows = records
          .map((record, index) => ({ record, photos: photoGroups[index] }))
          .filter(({ record }) => record.grade === grade)
          .map(({ record, photos }) => ({
            id: Date.now() + Math.random(),
            recordId: record.id,
            barcode: record.barcode,
            quantity: record.quantity,
            exceptionReason: record.exceptionReason,
            photos,
          }));
        return [grade, rows.length ? rows : [newDraft(grade)]];
      }),
      ) as Record<Grade, DraftRow[]>;
      setDrafts(grouped);
      setEditingExisting(true);
      requestAnimationFrame(() =>
        document.querySelector(".entry")?.scrollIntoView({ behavior: "smooth", block: "start" }),
      );
    } catch (error) {
      notify(`读取原有图片失败：${String(error)}`);
    }
  };
  const cancelEdit = () => {
    setDrafts(emptyDrafts());
    setEditingExisting(false);
    setIsDirty(false);
  };
  const saveAll = async () => {
    if (carton.status === "completed") {
      notify("该箱已完成，请先点击“重新打开”再修改");
      return;
    }
    if (!active.length && !editingExisting) {
      notify("请先输入商品条码");
      return;
    }
    if (
      active.some(
        (x) => !Number.isInteger(x.row.quantity) || x.row.quantity < 1,
      )
    ) {
      notify("数量必须是正整数");
      return;
    }
    if (active.some((x) => !x.row.exceptionReason.trim())) {
      notify("每行都必须填写异常原因");
      return;
    }
    if (
      active.some(
        (x) => (x.grade === "B" || x.grade === "C") && !x.row.recordId && !x.row.photos.length,
      )
    ) {
      notify("B/C 级每行都必须至少添加 1 张图片");
      return;
    }
    try {
      await api.replaceCartonRecords({
        batchId: batch.id,
        cartonId: carton.id,
        inspector: inspectorDraft.trim(),
        replaceExisting: editingExisting,
        records: active.map(({ grade, row }) => ({
            id: row.recordId,
            barcode: row.barcode.trim(),
            grade,
            quantity: row.quantity,
            exceptionReason: row.exceptionReason.trim(),
            photos: row.photos,
          })),
      });
      setDrafts(emptyDrafts());
      setEditingExisting(false);
      setIsDirty(false);
      await refresh();
      notify(editingExisting ? "本箱修改已保存" : "保存成功");
    } catch (e) {
      notify(String(e));
    }
  };
  const difference =
    carton.referenceQty === null
      ? null
      : carton.inspectedQty - carton.referenceQty;
  return (
    <>
      <section className="summary product-summary">
        <div>
          <h2>箱号 {carton.cartonNo}</h2>
          <p>
            参考数量 {carton.referenceQty ?? "无"} · 已质检{" "}
            {carton.inspectedQty} · 装箱数量 {carton.sealedQty}
          </p>
        </div>
        <label className="inspector-field">
          质检人员
          <span>
            <input
              value={inspectorDraft}
              onChange={(event) => {
                setInspectorDraft(event.target.value);
                setIsDirty(event.target.value.trim() !== carton.inspector || isDirty);
              }}
              placeholder="输入质检人员"
            />
          </span>
        </label>
        <div className="upc-list">
          {products.map((product) => (
            <button
              key={product.id}
              className={selectedUpc === product.upc ? "active" : ""}
              onClick={() =>
                setSelectedUpc((current) =>
                  current === product.upc ? null : product.upc,
                )
              }
            >
              <strong>{product.upc}</strong>
              <span>：{product.unitsPerCarton}</span>
            </button>
          ))}
          {!products.length && (
            <span className="no-product">该箱暂无导入的 UPC</span>
          )}
        </div>
      </section>
      {selectedProduct && (
        <section className="product-detail">
          <div>
            <span>UPC</span>
            <strong>{selectedProduct.upc}</strong>
          </div>
          <div>
            <span>货号</span>
            <strong>{selectedProduct.itemNo || "—"}</strong>
          </div>
          <div>
            <span>颜色名称</span>
            <strong>{selectedProduct.colorName || "—"}</strong>
          </div>
          <div>
            <span>颜色编号</span>
            <strong>{selectedProduct.colorNo || "—"}</strong>
          </div>
          <div>
            <span>商品描述</span>
            <strong>{selectedProduct.description || "—"}</strong>
          </div>
          <div>
            <span>尺寸</span>
            <strong>{selectedProduct.sizeDimension || "—"}</strong>
          </div>
          <div>
            <span>箱数</span>
            <strong>{selectedProduct.cartonCount ?? "—"}</strong>
          </div>
          <div>
            <span>每箱数量</span>
            <strong>{selectedProduct.unitsPerCarton}</strong>
          </div>
          <div>
            <span>总数量</span>
            <strong>{selectedProduct.totalUnits ?? "—"}</strong>
          </div>
        </section>
      )}
      {carton.status !== "completed" && (
        <section className="entry">
          <div className="section-title">
            <h3>{editingExisting ? "修改本箱录入信息" : "质检录入"}</h3>
            {editingExisting && <button onClick={cancelEdit}>取消修改</button>}
          </div>
          {gradeDisplayOrder.map((grade) => (
            <GradePanel
              key={grade}
              grade={grade}
              rows={drafts[grade]}
              products={products}
              add={(count) => add(grade, count)}
              remove={(id) => remove(grade, id)}
              update={(id, p) => update(grade, id, p)}
              addPhotos={(id, files) => addPhotos(grade, id, files)}
            />
          ))}
          <button className="primary save" onClick={saveAll}>
            {editingExisting ? "保存本箱修改" : "保存全部录入"}
          </button>
        </section>
      )}
      <section className="records-layout">
        <div className="records">
          <div className="section-title">
            <h3>
              {selectedUpc ? `UPC ${selectedUpc} 的录入明细` : "本箱已录入明细"}
            </h3>
            <div className="record-actions">
              {carton.status !== "completed" && (
                <button
                  disabled={!records.length || editingExisting}
                  onClick={() => beginEdit()}
                >
                  修改本箱
                </button>
              )}
              {carton.status === "completed" ? (
                <button
                  onClick={async () => {
                    try {
                      await api.reopenCarton(carton.id);
                      await refresh();
                      notify("已重新打开该箱，可继续修改");
                    } catch (e) {
                      notify(String(e));
                    }
                  }}
                >
                  重新打开
                </button>
              ) : (
                <button
                  disabled={!records.length || editingExisting}
                  onClick={async () => {
                    const inspector = inspectorDraft.trim();
                                        const reference =
                      carton.referenceQty === null
                        ? "无"
                        : String(carton.referenceQty);
                    const diff =
                      difference === null
                        ? "无参考数量"
                        : difference === 0
                          ? "一致"
                          : difference > 0
                            ? `多 ${difference}`
                            : `少 ${Math.abs(difference)}`;
                    if (
                      !confirm(
                        `质检人员：${inspector || "未填写"}\n实际质检：${carton.inspectedQty}\n参考数量：${reference}\n差异：${diff}\nA良品/B可修/C不可修/D可增值：${carton.gradeA}/${carton.gradeB}/${carton.gradeC}/${carton.gradeD}\n装箱数量（A+B+D）：${carton.sealedQty}\n\n确认完成本箱？`,
                      )
                    )
                      return;
                    try {
                      if (inspector !== carton.inspector) {
                        await api.updateCartonInspector(carton.id, inspector);
                      }
                      await api.completeCarton(carton.id);
                      await refresh();
                      notify("本箱已完成");
                    } catch (e) {
                      notify(String(e));
                    }
                  }}
                >
                  完成本箱
                </button>
              )}
            </div>
          </div>
          <table>
            <thead>
              <tr>
                <th>序号</th>
                <th>商品条码</th>
                <th>等级</th>
                <th>数量</th>
                <th>异常原因</th>
              </tr>
            </thead>
            <tbody>
              {visibleRecords.map((r, i) => (
                <tr key={r.id}>
                  <td>{i + 1}</td>
                  <td>{r.barcode}</td>
                  <td>
                    <span className={`grade g${r.grade}`}>{r.grade}</span>
                  </td>
                  <td>{r.quantity}</td>
                  <td>{r.exceptionReason || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {selectedUpc && !visibleRecords.length && (
            <p className="table-empty">该 UPC 暂无质检记录</p>
          )}
        </div>
        <aside className="reference-card">
          <h3>数量参考</h3>
          <dl>
            <div>
              <dt>导入参考数量</dt>
              <dd>{carton.referenceQty ?? "无参考"}</dd>
            </div>
            <div>
              <dt>实际质检数量</dt>
              <dd>{carton.inspectedQty}</dd>
            </div>
            <div>
              <dt>装箱数量</dt>
              <dd>{carton.sealedQty}</dd>
            </div>
            <div>
              <dt>差异</dt>
              <dd
                className={
                  difference === 0
                    ? "match"
                    : difference === null
                      ? ""
                      : "mismatch"
                }
              >
                {difference === null
                  ? "无参考"
                  : difference === 0
                    ? "一致"
                    : difference > 0
                      ? `多 ${difference}`
                      : `少 ${Math.abs(difference)}`}
              </dd>
            </div>
          </dl>
          <div className="mini-grades">
            {stats.map(([g, n]) => (
              <span key={g} className={`grade g${g}`}>
                {g} {n}
              </span>
            ))}
          </div>
          <button
            type="button"
            className="copy-seal-summary"
            onClick={async () => {
              const parts = (["A", "D", "B"] as Grade[])
                .map((grade) => [grade, carton[`grade${grade}` as keyof Carton]] as const)
                .filter(([, count]) => Number(count) > 0)
                .map(([grade, count]) => `${grade} ${count}件`);
              let text = `${carton.cartonNo}箱封箱，共${carton.sealedQty}件`;
              if (parts.length) text += `，其中${parts.join("，")}`;
              if (carton.gradeC > 0) text += `，已取出${carton.gradeC}件C`;
              try {
                await writeText(text);
                notify("封箱信息已复制");
              } catch (error) {
                notify(`复制失败：${String(error)}`);
              }
            }}
          >
            复制封箱信息
          </button>
        </aside>
      </section>
    </>
  );
}

function GradePanel({
  grade,
  rows,
  products,
  add,
  remove,
  update,
  addPhotos,
}: {
  grade: Grade;
  rows: DraftRow[];
  products: CartonProduct[];
  add: (count: number) => void;
  remove: (id: number) => void;
  update: (id: number, p: Partial<DraftRow>) => void;
  addPhotos: (id: number, files: File[]) => void;
}) {
  const [addCount, setAddCount] = useState(1);
  const [preview, setPreview] = useState<{ photos: PhotoInput[]; index: number } | null>(null);
  const autoBarcode = useMemo(() => {
    const unique = [...new Set(products.map((product) => product.upc.trim()).filter(Boolean))];
    return unique.length === 1 ? unique[0] : "";
  }, [products]);
  const [pasteMenu, setPasteMenu] = useState<{
    rowId: number;
    x: number;
    y: number;
  } | null>(null);
  const fileInputs = useRef(new Map<number, HTMLInputElement>());
  const lastRightClick = useRef(0);
  useEffect(() => {
    if (!pasteMenu) return;
    const close = () => setPasteMenu(null);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("keydown", escape);
    };
  }, [pasteMenu]);
  useEffect(() => {
    if (!preview) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPreview(null);
      if (event.key === "ArrowLeft")
        setPreview((value) => value && ({ ...value, index: (value.index - 1 + value.photos.length) % value.photos.length }));
      if (event.key === "ArrowRight")
        setPreview((value) => value && ({ ...value, index: (value.index + 1) % value.photos.length }));
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [preview]);
  const pasteFiles = (id: number, items: DataTransferItemList) => {
    const files = Array.from(items)
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file));
    if (files.length) addPhotos(id, files);
  };
  const readClipboard = async (id: number) => {
    setPasteMenu(null);
    try {
      const filePhoto = await api.readClipboardFileImage();
      if (filePhoto) {
        const binary = atob(filePhoto.dataBase64);
        const bytes = Uint8Array.from(binary, (character) =>
          character.charCodeAt(0),
        );
        addPhotos(id, [
          new File([bytes], filePhoto.name, {
            type: photoMimeType(filePhoto.dataBase64),
          }),
        ]);
        return;
      }
      const clipboardImage = await readImage();
      try {
        const [rgba, size] = await Promise.all([
          clipboardImage.rgba(),
          clipboardImage.size(),
        ]);
        if (!size.width || !size.height) throw new Error("剪贴板图片尺寸无效");
        const expectedLength = size.width * size.height * 4;
        if (rgba.length !== expectedLength)
          throw new Error(
            `剪贴板图片数据不完整（需要 ${expectedLength} 字节，实际 ${rgba.length} 字节）`,
          );
        const pixels = new Uint8ClampedArray(rgba);
        let hasVisiblePixel = false;
        for (let index = 3; index < pixels.length; index += 4) {
          if (pixels[index] !== 0) {
            hasVisiblePixel = true;
            break;
          }
        }
        // Windows DIB/微信剪贴板有时将未使用的 Alpha 通道全部设为 0，
        // 若原样写入 PNG，整张图片会变成完全透明。
        if (!hasVisiblePixel) {
          for (let index = 3; index < pixels.length; index += 4) {
            pixels[index] = 255;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = size.width;
        canvas.height = size.height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("无法处理剪贴板图片");
        context.putImageData(
          new ImageData(pixels, size.width, size.height),
          0,
          0,
        );
        const blob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (value) =>
              value ? resolve(value) : reject(new Error("图片转换失败")),
            "image/png",
          ),
        );
        addPhotos(id, [
          new File([blob], `微信粘贴图片-${Date.now()}.png`, {
            type: "image/png",
          }),
        ]);
      } finally {
        await clipboardImage.close();
      }
    } catch (error) {
      alert(
        `无法读取剪贴板图片：${String(error)}\n请先在微信中复制图片，再右键图片录入区域选择“粘贴图片”。`,
      );
    }
  };
  return (
    <>
      <div className={`grade-panel panel-${grade}`}>
        <div className="grade-panel-title">
          <span className={`grade g${grade}`}>{grade}级 · {gradeNames[grade]}</span>
          <input
            className="add-row-count"
            type="number"
            min="1"
            max="100"
            value={addCount}
            aria-label={`${grade}级新增条数`}
            onChange={(event) => setAddCount(Number(event.target.value))}
          />
          <button
            className="add-row"
            onClick={() => {
              if (!Number.isInteger(addCount) || addCount < 1 || addCount > 100) return;
              add(addCount);
            }}
            title={`增加 ${addCount} 行 ${grade} 级记录`}
          >
            ＋ 新增
          </button>
        </div>
        <div className="draft-head">
          <span>商品条码</span>
          <span>数量</span>
          <span>异常原因</span>
          <span>图片</span>
          <span />
        </div>
        {rows.map((row, index) => (
          <div className="draft-row" key={row.id}>
            <input
              list={`upc-options-${grade}`}
              autoFocus={index === rows.length - 1 && rows.length > 1}
              value={row.barcode}
              onChange={(e) => update(row.id, { barcode: e.target.value })}
              placeholder="输入或扫码"
            />
            {index === 0 && (
              <datalist id={`upc-options-${grade}`}>
                {[...new Set(products.map((product) => product.upc))].map((upc) => (
                  <option value={upc} key={upc} />
                ))}
              </datalist>
            )}
            <input
              type="number"
              min="1"
              step="1"
              value={row.quantity}
              onChange={(e) =>
                update(row.id, { quantity: Number(e.target.value) })
              }
            />
            <input
              value={row.exceptionReason}
              onChange={(e) => {
                const exceptionReason = e.target.value;
                update(row.id, {
                  exceptionReason,
                  ...(exceptionReason.trim() && !row.barcode.trim() && autoBarcode
                    ? { barcode: autoBarcode }
                    : {}),
                });
              }}
              placeholder="输入条码后必填"
            />
            <div
                className="drop-zone photo-zone"
                role="button"
                tabIndex={0}
                onClick={(event) => {
                  if (Date.now() - lastRightClick.current < 350) return;
                  const target = event.target as HTMLElement;
                  if (target.closest("button, input, .photo-preview")) return;
                  fileInputs.current.get(row.id)?.click();
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" && event.key !== " ") return;
                  event.preventDefault();
                  fileInputs.current.get(row.id)?.click();
                }}
                onPaste={(event) => {
                  event.preventDefault();
                  pasteFiles(row.id, event.clipboardData.items);
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  lastRightClick.current = Date.now();
                  setPasteMenu({
                    rowId: row.id,
                    x: event.clientX,
                    y: event.clientY,
                  });
                }}
              >
                <input
                  ref={(element) => {
                    if (element) fileInputs.current.set(row.id, element);
                    else fileInputs.current.delete(row.id);
                  }}
                  type="file"
                  accept="image/png,image/jpeg"
                  multiple
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) => {
                    addPhotos(row.id, [...(event.target.files ?? [])]);
                    event.target.value = "";
                  }}
                />
                <span>
                  {row.photos.length
                    ? row.photos.map((p, i) => (
                        <span
                          className="photo-preview"
                          key={`${p.name}-${i}`}
                          title={p.name}
                        >
                          <img
                            src={`data:${photoMimeType(p.dataBase64)};base64,${p.dataBase64}`}
                            alt={p.name}
                            onClick={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              setPreview({ photos: row.photos, index: i });
                            }}
                          />
                          <button
                            type="button"
                            aria-label={`删除图片 ${p.name}`}
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              update(row.id, {
                                photos: row.photos.filter((_, x) => x !== i),
                              });
                            }}
                          >
                            ×
                          </button>
                        </span>
                      ))
                    : grade === "A" || grade === "D"
                      ? "选填：左键选择，右键粘贴"
                      : "必填：左键选择，右键粘贴"}
                </span>
            </div>
            <button
              className="danger remove-row"
              onClick={() => remove(row.id)}
            >
              删除
            </button>
          </div>
        ))}
      </div>
      {pasteMenu &&
        createPortal(
          <div
            className="photo-context-menu"
            style={{ left: pasteMenu.x, top: pasteMenu.y }}
            role="menu"
            onClick={(event) => event.stopPropagation()}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => readClipboard(pasteMenu.rowId)}
            >
              粘贴图片
            </button>
          </div>,
          document.body,
        )}
      {preview &&
        createPortal(
          <div className="photo-lightbox" role="dialog" aria-modal="true" onClick={() => setPreview(null)}>
            <button className="photo-lightbox-close" aria-label="关闭图片预览" onClick={() => setPreview(null)}>×</button>
            {preview.photos.length > 1 && (
              <button className="photo-lightbox-prev" aria-label="上一张" onClick={(event) => {
                event.stopPropagation();
                setPreview({ ...preview, index: (preview.index - 1 + preview.photos.length) % preview.photos.length });
              }}>‹</button>
            )}
            <img
              onClick={(event) => event.stopPropagation()}
              src={`data:${photoMimeType(preview.photos[preview.index].dataBase64)};base64,${preview.photos[preview.index].dataBase64}`}
              alt={preview.photos[preview.index].name}
            />
            {preview.photos.length > 1 && (
              <button className="photo-lightbox-next" aria-label="下一张" onClick={(event) => {
                event.stopPropagation();
                setPreview({ ...preview, index: (preview.index + 1) % preview.photos.length });
              }}>›</button>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

function BatchDialog({
  close,
  save,
}: {
  close: () => void;
  save: (v: typeof emptyBatch) => Promise<void>;
}) {
  const [v, setV] = useState(emptyBatch);
  return (
    <div className="modal">
      <div className="dialog">
        <h2>新建质检批次</h2>
        <div className="form-grid">
          {Object.entries(v).map(([k, val]) => (
            <label key={k}>
              {batchLabels[k] ?? k}
              <input
                type={
                  typeof val === "number"
                    ? "number"
                    : k === "inspectionDate"
                      ? "date"
                      : "text"
                }
                value={val}
                onChange={(e) =>
                  setV({
                    ...v,
                    [k]:
                      typeof val === "number"
                        ? Number(e.target.value)
                        : e.target.value,
                  })
                }
              />
            </label>
          ))}
        </div>
        <div className="dialog-actions">
          <button onClick={close}>取消</button>
          <button className="primary" onClick={() => save(v)}>
            创建
          </button>
        </div>
      </div>
    </div>
  );
}

function NameDialog({
  title,
  initialName = "",
  close,
  save,
}: {
  title: string;
  initialName?: string;
  close: () => void;
  save: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  return (
    <div className="modal">
      <div className="dialog carton-action-dialog">
        <h2>{title}</h2>
        <label>品牌名称<input autoFocus value={name} onChange={(event) => setName(event.target.value)} /></label>
        <div className="dialog-actions">
          <button onClick={close}>取消</button>
          <button className="primary" disabled={busy || !name.trim()} onClick={async () => {
            setBusy(true);
            try { await save(name.trim()); } finally { setBusy(false); }
          }}>{busy ? "保存中…" : "保存"}</button>
        </div>
      </div>
    </div>
  );
}
function DeleteBrandDialog({
  brand,
  close,
  remove,
}: {
  brand: Brand;
  close: () => void;
  remove: () => Promise<void>;
}) {
  const [stage, setStage] = useState<1 | 2>(1);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  if (stage === 1)
    return (
      <div className="modal delete-modal">
        <div className="dialog delete-warning">
          <div className="warning-symbol">!</div>
          <h2>删除品牌？</h2>
          <p>
            品牌 <strong>{brand.name}</strong> 下的 {brand.cartonCount} 个箱号、商品信息、
            质检记录和图片都将被永久删除。
          </p>
          <div className="dialog-actions">
            <button onClick={close}>取消</button>
            <button className="danger-button" onClick={() => setStage(2)}>继续删除</button>
          </div>
        </div>
      </div>
    );
  return (
    <div className="modal delete-modal second-confirm">
      <div className="dialog delete-confirm">
        <h2>再次确认删除</h2>
        <p>请输入完整品牌名称 <strong>{brand.name}</strong>：</p>
        <input autoFocus value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="输入完整品牌名称" />
        <div className="dialog-actions">
          <button onClick={close}>取消</button>
          <button className="danger-button" disabled={busy || typed !== brand.name} onClick={async () => {
            setBusy(true);
            try { await remove(); } finally { setBusy(false); }
          }}>{busy ? "删除中…" : "永久删除品牌"}</button>
        </div>
      </div>
    </div>
  );
}
function DeleteBatchDialog({
  batch,
  close,
  remove,
}: {
  batch: Batch;
  close: () => void;
  remove: () => Promise<void>;
}) {
  const [stage, setStage] = useState<1 | 2>(1);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  if (stage === 1)
    return (
      <div className="modal delete-modal">
        <div className="dialog delete-warning">
          <div className="warning-symbol">!</div>
          <h2>删除批次？</h2>
          <p>
            批次 <strong>{batch.batchNo}</strong>{" "}
            及其中所有箱号、质检记录和图片将被永久删除。
          </p>
          <div className="dialog-actions">
            <button onClick={close}>取消</button>
            <button className="danger-button" onClick={() => setStage(2)}>
              继续
            </button>
          </div>
        </div>
      </div>
    );
  return (
    <div className="modal delete-modal second-confirm">
      <div className="dialog delete-confirm">
        <h2>最终确认</h2>
        <p>
          请输入批次号 <strong>{batch.batchNo}</strong> 确认删除：
        </p>
        <input
          autoFocus
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          placeholder="输入完整批次号"
        />
        <div className="dialog-actions">
          <button onClick={close}>返回</button>
          <button
            className="danger-button"
            disabled={typed !== batch.batchNo || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await remove();
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "正在删除…" : "永久删除"}
          </button>
        </div>
      </div>
    </div>
  );
}
function CartonDialog({
  batchId,
  brandId,
  saved,
}: {
  batchId: number;
  brandId: number;
  saved: () => Promise<void>;
}) {
  const [no, setNo] = useState("");
  const close = () =>
    (document.getElementById("new-carton") as HTMLDialogElement)?.close();
  return (
    <dialog id="new-carton">
      <h2>添加箱号</h2>
      <label>
        箱号
        <input value={no} onChange={(e) => setNo(e.target.value)} />
      </label>
      <div className="dialog-actions">
        <button onClick={close}>取消</button>
        <button
          className="primary"
          onClick={async () => {
            await api.createCarton(batchId, brandId, no);
            setNo("");
            close();
            await saved();
          }}
        >
          保存
        </button>
      </div>
    </dialog>
  );
}
function CartonActionDialog({
  action,
  close,
  save,
}: {
  action: { carton: Carton; type: "rename" | "delete" };
  close: () => void;
  save: (value: string) => Promise<void>;
}) {
  const [value, setValue] = useState(action.carton.cartonNo);
  const [busy, setBusy] = useState(false);
  return (
    <div className="modal">
      <div className="dialog carton-action-dialog">
        <h2>{action.type === "rename" ? "修改箱号" : "删除该箱"}</h2>
        {action.type === "rename" ? (
          <label>
            新箱号
            <input
              autoFocus
              value={value}
              onChange={(event) => setValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && value.trim()) save(value.trim());
              }}
            />
          </label>
        ) : (
          <p>
            确定删除箱号 <strong>{action.carton.cartonNo}</strong>？该箱的
            UPC、质检记录和图片也会一并删除，此操作无法撤销。
          </p>
        )}
        <div className="dialog-actions">
          <button onClick={close}>取消</button>
          <button
            className={action.type === "delete" ? "danger-button" : "primary"}
            disabled={busy || (action.type === "rename" && !value.trim())}
            onClick={async () => {
              setBusy(true);
              try {
                await save(value.trim());
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "处理中…" : action.type === "rename" ? "保存" : "确认删除"}
          </button>
        </div>
      </div>
    </div>
  );
}
function ReportDialog({
  batch,
  brand,
  cartons,
  close,
}: {
  batch: Batch;
  brand?: Brand;
  cartons: Carton[];
  close: () => void;
}) {
  const [reportCopied, setReportCopied] = useState(false);
  const [reportRecords, setReportRecords] = useState<RecordRow[]>([]);
  useEffect(() => {
    Promise.all(cartons.map((c) => api.listRecords(batch.id, c.id)))
      .then((rows) => setReportRecords(rows.flat()))
      .catch(() => setReportRecords([]));
  }, [batch.id, cartons]);
  const reasons = (grade: Grade, brandId?: number) => [...new Set(reportRecords
    .filter((r) => r.grade === grade && (!brandId || cartons.find((c) => c.id === r.cartonId)?.brandId === brandId))
    .map((r) => r.exceptionReason.trim()).filter(Boolean))].join("、");
  const totals = {
    A: cartons.reduce((n, c) => n + c.gradeA, 0),
    B: cartons.reduce((n, c) => n + c.gradeB, 0),
    C: cartons.reduce((n, c) => n + c.gradeC, 0),
    D: cartons.reduce((n, c) => n + c.gradeD, 0),
  };
  const total = totals.A + totals.B + totals.C + totals.D;
  const completedCartons = cartons.filter((carton) => carton.status === "completed").length;
  const inspectorTotals = cartons
    .filter((carton) => carton.status === "completed")
    .reduce(
      (groups, carton) => {
        const name = carton.inspector.trim() || "未填写";
        groups[name] = (groups[name] ?? 0) + carton.inspectedQty;
        return groups;
      },
      {} as Record<string, number>,
    );
  const inspectorRows = Object.entries(inspectorTotals).sort((a, b) =>
    b[1] === a[1] ? a[0].localeCompare(b[0], "zh-Hans-CN") : b[1] - a[1],
  );
  const brandRows = Object.values(
    cartons.reduce((groups, carton) => {
      const row = groups[carton.brandId] ?? {
        id: carton.brandId, name: carton.brandName, cartons: 0, completed: 0,
        A: 0, B: 0, C: 0, D: 0, inspected: 0,
      };
      row.cartons += 1;
      row.completed += carton.status === "completed" ? 1 : 0;
      row.A += carton.gradeA; row.B += carton.gradeB; row.C += carton.gradeC; row.D += carton.gradeD;
      row.inspected += carton.inspectedQty;
      groups[carton.brandId] = row;
      return groups;
    }, {} as Record<number, { id: number; name: string; cartons: number; completed: number; A: number; B: number; C: number; D: number; inspected: number }>),
  );
  return (
    <div className="modal report-modal">
      <div className="dialog report-dialog">
        <div className="section-title">
          <div>
            <h2>{batch.batchNo}{brand ? ` · ${brand.name}` : ""} 报表</h2>
            <p>
              {!brand && `品牌：${brandRows.length} · `}总箱数：{cartons.length} · 已完成：{completedCartons} · 未完成：{cartons.length - completedCartons} · 质检总数：{total}
            </p>
          </div>
          <button onClick={close}>关闭</button>
        </div>
        <div className="report-grades">
          {gradeDisplayOrder.map((grade) => (
            <div className={`report-grade panel-${grade}`} key={grade}>
              <span className={`grade g${grade}`}>{grade}级 · {gradeNames[grade]}</span>
              <strong>{totals[grade]}</strong>
              <small>
                {total
                  ? `${((totals[grade] / total) * 100).toFixed(1)}%`
                  : "0.0%"}
                {reasons(grade) ? `（${reasons(grade)}）` : ""}
              </small>
              <i
                style={{
                  width: `${total ? (totals[grade] / total) * 100 : 0}%`,
                }}
              />
            </div>
          ))}
        </div>
        {!brand && (
          <>
            <div className="section-title report-subtitle">
              <h3>品牌汇总</h3>
              <button onClick={async () => {
                const today = new Date();
                const heading = `加拿大多伦多截止${today.getMonth() + 1}月${today.getDate()}日质检情况汇报：`;
                const body = brandRows.map((row) => {
                  const total = row.inspected;
                  const percent = (quantity: number) => total ? ((quantity / total) * 100).toFixed(1) : "0.0";
                  const gradeSummary = gradeDisplayOrder
                    .map((grade) => `${grade}级${row[grade]}件，占${percent(row[grade])}%${reasons(grade, row.id) ? `（${reasons(grade, row.id)}）` : ""}`)
                    .join("；\n");
                  return `${row.name} 共${total}件。\n${gradeSummary}。`;
                }).join("\n\n");
                await writeText(`${heading}\n\n${body}`);
                setReportCopied(true);
                window.setTimeout(() => setReportCopied(false), 1800);
              }}>{reportCopied ? "已复制" : "复制信息"}</button>
            </div>
            <div className="report-table">
              <table>
                <thead><tr><th>品牌</th><th>总箱数</th><th>已完成</th><th>未完成</th>{gradeDisplayOrder.map((grade) => <th key={grade}>{grade}</th>)}<th>质检数量</th></tr></thead>
                <tbody>{brandRows.map((row) => <tr key={row.id}><td>{row.name}</td><td>{row.cartons}</td><td>{row.completed}</td><td>{row.cartons - row.completed}</td>{gradeDisplayOrder.map((grade) => <td key={grade}>{row[grade]}</td>)}<td>{row.inspected}</td></tr>)}</tbody>
              </table>
              {!brandRows.length && <p className="table-empty">暂无品牌数据</p>}
            </div>
          </>
        )}
        <h3>质检人员完成数量</h3>
        <div className="report-table inspector-report-table">
          <table>
            <thead>
              <tr>
                <th>质检人员</th>
                <th>完成产品数量</th>
              </tr>
            </thead>
            <tbody>
              {inspectorRows.map(([name, quantity]) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td>{quantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!inspectorRows.length && (
            <p className="table-empty">暂无已完成箱号</p>
          )}
        </div>
        <h3>箱号出入</h3>
        <div className="report-table">
          <table>
            <thead>
              <tr>
                {!brand && <th>品牌</th>}
                <th>箱号</th>
                <th>参考数量</th>
                <th>实际数量</th>
                <th>质检人员</th>
                <th>差异</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {cartons.map((c) => {
                const diff =
                  c.referenceQty === null
                    ? null
                    : c.inspectedQty - c.referenceQty;
                const state =
                  c.inspectedQty === 0
                    ? "未质检"
                    : diff === null
                      ? "无参考"
                      : diff === 0
                        ? "一致"
                        : diff > 0
                          ? `多 ${diff}`
                          : `少 ${Math.abs(diff)}`;
                return (
                  <tr
                    key={c.id}
                    className={
                      diff === 0
                        ? "match-row"
                        : diff === null
                          ? ""
                          : "mismatch-row"
                    }
                  >
                    {!brand && <td>{c.brandName}</td>}
                    <td>{c.cartonNo}</td>
                    <td>{c.referenceQty ?? "—"}</td>
                    <td>{c.inspectedQty}</td>
                    <td>{c.inspector || "—"}</td>
                    <td>
                      {diff === null ? "—" : diff > 0 ? `+${diff}` : diff}
                    </td>
                    <td>{state}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
function Notice({ text, close }: { text: string; close: () => void }) {
  return (
    <div className="notice">
      {text}
      <button onClick={close}>×</button>
    </div>
  );
}
const batchLabels: Record<string, string> = {
  batchNo: "批次号",
  inspectionDate: "质检日期",
};
const fileData = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = reject;
    r.readAsDataURL(file);
  });
const photoMimeType = (dataBase64: string) => {
  if (dataBase64.startsWith("iVBOR")) return "image/png";
  if (dataBase64.startsWith("/9j/")) return "image/jpeg";
  if (dataBase64.startsWith("R0lGOD")) return "image/gif";
  if (dataBase64.startsWith("UklGR")) return "image/webp";
  return "image/jpeg";
};
async function exportData(batchId: number, brandId?: number) {
  const outputDir = await open({
    directory: true,
    multiple: false,
    title: "选择 Excel 导出文件夹",
  });
  if (!outputDir) return;
  const files = brandId
    ? await api.exportBrand(batchId, brandId, outputDir)
    : await api.exportBatch(batchId, outputDir);
  alert(`导出完成：\n${files.join("\n")}`);
}
export default App;
