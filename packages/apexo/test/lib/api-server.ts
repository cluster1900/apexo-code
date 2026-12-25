import { createServer } from "node:http"
import { NodeHttpServer, NodeServices } from "@effect/platform-node"
import { Layer } from "effect"
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/unstable/http"
import { layerWebSocketConstructorGlobal } from "effect/unstable/socket/Socket"
import { createRoutes } from "@apexo/server/routes"

// A wildcard listener can share a port with an IPv4 listener on macOS.
// Bind the exact address the test client uses.
const localServer = HttpServer.layerTestClient.pipe(
  Layer.provide(
    Layer.fresh(FetchHttpClient.layer).pipe(
      Layer.provide(Layer.succeed(FetchHttpClient.RequestInit)({ keepalive: false })),
    ),
  ),
  Layer.provideMerge(NodeHttpServer.layer(createServer, { host: "127.0.0.1", port: 0 })),
)

export const apiServer = HttpRouter.serve(createRoutes(), { disableListenLog: true, disableLogger: true }).pipe(
  Layer.provide(HttpServer.layerServices),
  Layer.provide(layerWebSocketConstructorGlobal),
  Layer.provideMerge(localServer),
  Layer.provideMerge(NodeServices.layer),
)
