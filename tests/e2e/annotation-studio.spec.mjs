import { test, expect } from "@playwright/test";

async function createTestPng(page, colour) {
  const base64 = await page.evaluate((fill) => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext("2d");
    context.fillStyle = "#17191d";
    context.fillRect(0, 0, 512, 512);
    context.fillStyle = fill;
    context.fillRect(48, 48, 416, 416);
    context.strokeStyle = "#ffffff";
    context.lineWidth = 4;
    context.strokeRect(80, 80, 352, 352);
    return canvas.toDataURL("image/png").split(",")[1];
  }, colour);
  return Buffer.from(base64, "base64");
}

async function uploadImages(page) {
  await page.goto("/annotate");
  await expect(page.getByRole("button", { name: "Choose images" })).toBeEnabled();
  const first = await createTestPng(page, "#ff7048");
  const second = await createTestPng(page, "#4d86a8");
  await page.locator('input[type="file"]').setInputFiles([
    { name: "studio-first.png", mimeType: "image/png", buffer: first },
    { name: "studio-second.png", mimeType: "image/png", buffer: second },
  ]);
  // Wait for the complete multi-file import before opening the first image.
  // Otherwise the studio can briefly expose only the first item and disable
  // image navigation while the second file is still being committed.
  await expect(page.getByRole("button", { name: "Open studio-second.png for annotation" })).toBeVisible();
  await page.getByRole("button", { name: "Open studio-first.png for annotation" }).click();
  await expect(page.locator(".studio-vector-layer")).toBeVisible();
  await expect(page.locator(".studio-file strong")).toHaveText("studio-first.png");
}

function imagePoint(box, xRatio, yRatio) {
  return { x: box.x + box.width * xRatio, y: box.y + box.height * yRatio };
}

test("draw, select, delete, undo and redo a rectangle", async ({ page }) => {
  await uploadImages(page);
  await page.getByRole("button", { name: "Rectangle (R)" }).click();
  const layer = page.locator(".studio-vector-layer");
  const box = await layer.boundingBox();
  expect(box).not.toBeNull();

  const start = imagePoint(box, 0.34, 0.34);
  const end = imagePoint(box, 0.62, 0.62);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator(".studio-mask-format")).toContainText("VECTOR OBJECTS · 1");

  await page.getByRole("button", { name: "Select (S)" }).click();
  const centre = imagePoint(box, 0.48, 0.48);
  await page.mouse.click(centre.x, centre.y);
  const deleteButton = page.getByRole("button", { name: "Delete selected" });
  await expect(deleteButton).toBeEnabled();

  await page.getByRole("button", { name: "Preview Annotations" }).click();
  await page.getByRole("button", { name: "maskforge JSON" }).click();
  const originalBundle = JSON.parse(await page.locator(".studio-preview-code pre").textContent());
  const originalX = originalBundle.annotations[0].geometry.x;
  await page.getByRole("button", { name: "Close preview" }).click();

  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + 24, centre.y + 12, { steps: 4 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Preview Annotations" }).click();
  await page.getByRole("button", { name: "maskforge JSON" }).click();
  const movedBundle = JSON.parse(await page.locator(".studio-preview-code pre").textContent());
  expect(movedBundle.annotations[0].geometry.x).toBeGreaterThan(originalX);
  await page.getByRole("button", { name: "Close preview" }).click();

  await deleteButton.click();
  await expect(page.locator(".studio-mask-format")).toContainText("VECTOR OBJECTS · 0");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".studio-mask-format")).toContainText("VECTOR OBJECTS · 1");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(page.locator(".studio-mask-format")).toContainText("VECTOR OBJECTS · 0");
});

test("save annotations and navigate between images", async ({ page }) => {
  await uploadImages(page);
  await page.getByRole("button", { name: "Point (.)" }).click();
  const layer = page.locator(".studio-vector-layer");
  const box = await layer.boundingBox();
  expect(box).not.toBeNull();
  const point = imagePoint(box, 0.5, 0.5);
  await page.mouse.click(point.x, point.y);
  await expect(page.locator(".studio-mask-format")).toContainText("VECTOR OBJECTS · 1");
  await page.getByRole("button", { name: "Save vectors" }).click();
  await expect(page.locator(".studio-statusbar")).toContainText("SAVED");

  await page.getByRole("button", { name: "Next image" }).click();
  await expect(page.locator(".studio-file strong")).toHaveText("studio-second.png");
  await page.getByRole("button", { name: "Previous image" }).click();
  await expect(page.locator(".studio-file strong")).toHaveText("studio-first.png");
  await expect(page.locator(".studio-mask-format")).toContainText("VECTOR OBJECTS · 1");
});


test("finish a polygon as a closed editable mask, move it and delete it", async ({ page }) => {
  await uploadImages(page);
  const layer = page.locator(".studio-vector-layer");
  const box = await layer.boundingBox();
  expect(box).not.toBeNull();

  await page.getByRole("button", { name: "Polygon (P)" }).click();
  const vertices = [
    imagePoint(box, 0.32, 0.32),
    imagePoint(box, 0.62, 0.32),
    imagePoint(box, 0.58, 0.62),
    imagePoint(box, 0.34, 0.58),
  ];
  for (const vertex of vertices) await page.mouse.click(vertex.x, vertex.y);
  await page.keyboard.press("Enter");
  await expect(page.locator(".studio-mask-format")).toContainText("VECTOR OBJECTS · 1");

  const polygon = layer.locator("path").first();
  await expect(polygon).toHaveAttribute("d", /Z$/);
  const before = await polygon.getAttribute("d");

  await page.getByRole("button", { name: "Select (S)" }).click();
  const centre = imagePoint(box, 0.47, 0.46);
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + 30, centre.y + 18, { steps: 5 });
  await page.mouse.up();

  await expect.poll(async () => polygon.getAttribute("d")).not.toBe(before);
  await expect(page.getByRole("button", { name: "Delete selected" })).toBeEnabled();
  await page.getByRole("button", { name: "Delete selected" }).click();
  await expect(page.locator(".studio-mask-format")).toContainText("VECTOR OBJECTS · 0");
});
