# Azure

`provision.sh` puts the application and database onto Azure, in a resource group of their own:

| Part | Azure service | Notes |
| --- | --- | --- |
| Database | Azure Database for PostgreSQL Flexible Server | PostgreSQL 16, Burstable `Standard_B2ats_v2`, 32 GiB, 7-day backups, TLS required |
| Fastify | Azure Container Apps | One HTTPS origin for the React bundle, HTTP routes and WebSockets. The database URL comes from a Container Apps secret. |
| Image | Azure Container Registry (Basic) | The root Dockerfile builds the UI and copies it into one Fastify image. A managed identity pulls the image. |

## Run it

Needs the Azure CLI, and an account that can create resources and assign the `AcrPull` role in the subscription.

```bash
az login
```

```bash
infra/azure/provision.sh
```

It prints the subscription, region, names and sizes, and asks before creating anything. Set `AZURE_SUBSCRIPTION`, `AZURE_LOCATION`, `AZURE_GROUP` or `AZURE_PG_SKU` to change them. It ends by printing the site's URL.

Running the script again rebuilds the image and reuses the current database connection secret. For a new deployment, configure the optional Azure Maps, Azure OpenAI and operations secrets on the Fastify app as described in the [configuration guide](../../docs/development.md#configuration). No credentials are needed to build the site.

## Scaling

One replica stays warm. Azure can start a second copy of the same Fastify image under load. The replicas share PostgreSQL for persistent storage and live notifications.

## Remove it

```bash
az group delete --name itinerary-docs-development
```

That deletes the database and its backups along with everything else in the group.
