import { Hono } from "hono";
import { registerServerFonts } from "../../core/font-loader";
import { authMiddleware } from "../auth";

export const fontsRouter = new Hono();

// List discovered local fonts (public read; refresh=1 requires admin auth; raw path omitted)
fontsRouter.get("/", async (c) => {
  const refresh = c.req.query("refresh") === "1" || c.req.query("refresh") === "true";
  if (refresh) {
    let authorized = false;
    const authRes = await authMiddleware(c, async () => {
      authorized = true;
    });
    if (!authorized) {
      return authRes ?? c.json({ ok: false, error: "Unauthorized" }, 401);
    }
  }

  const fonts = registerServerFonts({ refresh }).map(({ path: _path, ...publicFont }) => publicFont);

  return c.json({
    ok: true,
    count: fonts.length,
    fonts,
  });
});
