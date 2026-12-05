import fs from "node:fs";
import path from "node:path";
import express, { type Express } from "express";

export function serveProductionStatic(app: Express, distPath: string): void {
  app.use(express.static(distPath));
  app.get("*", (request, response, next) => {
    if (
      request.path === "/api" ||
      request.path.startsWith("/api/") ||
      path.extname(request.path) ||
      !request.accepts("html")
    ) {
      next();
      return;
    }

    const notFoundPath = path.resolve(distPath, "404.html");
    if (fs.existsSync(notFoundPath)) {
      response.status(404).sendFile(notFoundPath, (error) => {
        if (error) next(error);
      });
      return;
    }
    response.sendStatus(404);
  });
}
