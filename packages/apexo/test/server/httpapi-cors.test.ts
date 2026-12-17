import { NodeHttpServer, NodeServices } from "@effect/platform-node"
import { Flag } from "@apexo/core/flag/flag"
import { createRoutes } from "@apexo/server/routes"
import { describe, expect } from "bun:test"
import { ConfigProvider, Effect, Layer } from "effect"
import { HttpClient, HttpClientRequest, HttpRouter, HttpServer } from "effect/unstable/http"
import * as Socket from "effect/unstable/socket/Socket"
import { Server } from "../../src/server/server"
import { resetDatabase } from "../fixture/db"
import { testEffect } from "../lib/effect"

const testStateLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const original = {
      APEXO_SERVER_PASSWORD: Flag.APEXO_SERVER_PASSWORD,
    }
    Flag.APEXO_SERVER_PASSWORD = "secret"
    yield* Effect.promise(() => resetDatabase())
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        Flag.APEXO_SERVER_PASSWORD = original.APEXO_SERVER_PASSWORD
        await resetDatabase()
      }),
    )
  }),
)

const servedRoutes = HttpRouter.serve(createRoutes(), { disableListenLog: true, disableLogger: true })

const it = testEffect(
  Layer.mergeAll(
    testStateLayer,
    servedRoutes.pipe(
      Layer.provide(HttpServer.layerServices),
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
      Layer.provideMerge(NodeHttpServer.layerTest),
      Layer.provideMerge(NodeServices.layer),
    ),
  ),
)

describe("HttpApi CORS", () => {
  it.live("allows browser preflight requests without credentials", () =>
    Effect.gen(function* () {
      const response = yield* HttpClientRequest.options("/api/location/path").pipe(
        HttpClientRequest.setHeaders({
          origin: "http://localhost:3000",
          "access-control-request-method": "GET",
          "access-control-request-headers": "authorization",
        }),
        HttpClient.execute,
      )

      expect(response.status).toBe(204)
      expect(response.headers["access-control-allow-origin"]).toBe("http://localhost:3000")
      expect(response.headers["access-control-allow-headers"]).toBe("authorization")
    }),
  )

  it.live("adds CORS headers to unauthorized responses", () =>
    Effect.gen(function* () {
      const web = HttpRouter.toWebHandler(
        createRoutes().pipe(
          Layer.provide(HttpServer.layerServices),
          Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ APEXO_SERVER_PASSWORD: "secret" }))),
        ),
        { disableLogger: true },
      )
      try {
        const response = yield* Effect.promise(() =>
          web.handler(
            new Request(new URL("/api/config/global", "http://localhost"), {
              headers: { origin: "http://localhost:3000" },
            }),
          ),
        )

        expect(response.status).toBe(401)
        expect(response.headers.get("access-control-allow-origin")).toBe("http://localhost:3000")
      } finally {
        yield* Effect.promise(() => web.dispose())
      }
    }),
  )

  it.live("uses custom CORS origins passed to the server", () =>
    Effect.gen(function* () {
      const listener = yield* Effect.acquireRelease(
        Effect.promise(() => Server.listen({ hostname: "127.0.0.1", port: 0, cors: ["https://custom.example"] })),
        (listener) => Effect.promise(() => listener.stop(true)),
      )

      const response = yield* Effect.promise(() =>
        fetch(new URL("/api/location/path", listener.url), {
          method: "OPTIONS",
          headers: {
            origin: "https://custom.example",
            "access-control-request-method": "GET",
            "access-control-request-headers": "authorization",
          },
        }),
      )

      expect(response.status).toBe(204)
      expect(response.headers.get("access-control-allow-origin")).toBe("https://custom.example")
      expect(response.headers.get("access-control-allow-headers")).toBe("authorization")

      const rejected = yield* Effect.promise(() =>
        fetch(new URL("/api/location/path", listener.url), {
          method: "OPTIONS",
          headers: {
            origin: "https://evil.example",
            "access-control-request-method": "GET",
            "access-control-request-headers": "authorization",
          },
        }),
      )

      expect(rejected.headers.get("access-control-allow-origin")).toBeNull()
    }),
  )
})
