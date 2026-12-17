declare const eda:any;
export function activate() {}

export async function openReview() {
  const id = "boardguardV4", frame = eda.sys_IFrame, html = "/iframe/index.html";
  const title = "BoardGuard · 原理图验收";
  // Panel API is alpha in 4.2. In 4.1 the right panel accepts built-in tabs only.
  if (typeof frame.openIFrameToPanel === "function") {
    try {
      if (await frame.openIFrameToPanel(id, html, "right", "sch-attr", { title, closeButton:true })) return;
    } catch { /* Older hosts can expose a stub before supporting panels. */ }
  }
  const {width,height} = eda.sys_Window.getViewportSize();
  const w = Math.min(364, width - 24);
  if (!await frame.openIFrame(html, w, Math.min(730, height - 120), id, {
    title, x:width - w - 16, y:68, grayscaleMask:false, minimizeButton:true, maximizeButton:true
  })) eda.sys_Dialog.showInformationMessage("无法打开验收面板，请检查扩展是否已打开。", title);
}
