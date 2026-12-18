import type { ApexoClient } from "@apexo/sdk/v2/client"

export async function removeProviderCredentials(client: ApexoClient, providerID: string) {
  const result = await client.v2.integration.get({ integrationID: providerID }).catch(() => undefined)
  const connections = result?.data?.data?.connections ?? []
  const ids = connections.flatMap((connection) => (connection.type === "credential" ? [connection.id] : []))
  await Promise.all(ids.map((credentialID) => client.v2.credential.remove({ credentialID }, { throwOnError: true })))
}
