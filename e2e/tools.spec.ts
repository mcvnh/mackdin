import { expect, test, type Page } from "@playwright/test";

const part = (page: Page, type: string) => page.locator(`svg.canvas g.part[data-part="${type}"]`);

/** An example, as a copy that can be edited. */
async function edit(page: Page, id: string) {
  await page.goto(`/app?example=${id}`);
  await page.getByRole("button", { name: "Duplicate to edit" }).first().click();
  await expect(page.getByLabel("Search parts")).toBeVisible();
}
async function click(page: Page, type: string) {
  const b = (await part(page, type).first().boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}

test("a calculator works out the parts and puts the circuit on an empty board, ready to run", async ({ page }) => {
  await edit(page, "rc-lowpass");
  await page.locator("svg.canvas").click({ position: { x: 20, y: 200 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await expect(page.locator("svg.canvas g.part")).toHaveCount(0);

  await page.getByRole("button", { name: "Design calculators" }).click();
  const dialog = page.getByRole("dialog", { name: "Design calculators" });
  await dialog.getByRole("button", { name: "Resistor for an LED" }).click();
  await dialog.getByLabel("Supply voltage").fill("1");
  await expect(dialog.getByRole("status")).toContainText("needs about");
  await expect(dialog.getByRole("button", { name: "Add to the board" })).toBeDisabled();
  await dialog.getByLabel("Supply voltage").fill("9");
  await expect(dialog.getByRole("status")).toContainText("750 Ω");
  await dialog.getByRole("button", { name: "Add to the board" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(part(page, "led")).toHaveCount(1);
  await expect(part(page, "vdc")).toHaveCount(1);
  // the LED lights from live values
  await expect(page.locator("svg.canvas .led-glow")).toHaveCount(1);
});

test("a part changes into another one between its wires, and back with undo", async ({ page }) => {
  await edit(page, "bjt-amp");
  const wires = await page.locator("svg.canvas .wire").count();
  expect(wires).toBeGreaterThan(5);
  await click(page, "npn");
  await page.getByLabel("Change into another part").selectOption("nmos");
  await expect(part(page, "nmos")).toHaveCount(1);
  await expect(part(page, "npn")).toHaveCount(0);
  await expect(page.locator("svg.canvas .wire")).toHaveCount(wires);
  await expect(page.getByRole("heading", { name: "N-channel MOSFET" })).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(part(page, "npn")).toHaveCount(1);
});

test("Ctrl F finds a part on the board and selects it", async ({ page }) => {
  await edit(page, "bjt-amp");
  await page.keyboard.press("Control+f");
  await page.keyboard.type("RC");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".inspector").getByLabel("Name", { exact: true })).toHaveValue("RC");
});

test("an oscillator that starts in balance gets going, and the results say why", async ({ page }) => {
  await page.goto("/app?example=function-generator");
  await expect(part(page, "opamp_ic")).toHaveCount(2);
  await page.keyboard.press("Control+Enter");
  await expect(page.locator(".warn-strip")).toContainText("started exactly balanced");
  await expect(page.getByText(/Frequency\s*1\.0\d+ kHz/).first()).toBeVisible();
});
