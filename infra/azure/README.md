# Azure

`provision.sh` puts the same three parts that run locally onto Azure, in a resource group of their own:

| Part | Azure service | Notes |
| --- | --- | --- |
| Database | Azure Database for PostgreSQL Flexible Server | PostgreSQL 16, Burstable `Standard_B1ms`, 32 GiB, 7-day backups, TLS required |
| API | Azure Container Apps | Internal ingress only. Reads `DATABASE_URL` from a Container Apps secret. |
| Web | Azure Container Apps | Public HTTPS. Reaches the API at its internal address inside the environment. |
| Images | Azure Container Registry (Basic) | Built in the cloud from this checkout. The apps pull with a managed identity, so no registry password exists. |

**Status: written, not yet run against Azure.** The images themselves are verified: the same Dockerfiles build and run together locally through `docker compose --profile app up --build`.

## Run it

Needs the Azure CLI, and an account that can create resources and assign the `AcrPull` role in the subscription.

```bash
az login
```

```bash
infra/azure/provision.sh
```

It prints the subscription, region, names and sizes, and asks before creating anything. Set `AZURE_SUBSCRIPTION`, `AZURE_LOCATION`, `AZURE_GROUP` or `AZURE_PG_SKU` to change them. It ends by printing the site's URL.

Running it again rebuilds both images, rolls the apps to them and rotates the database password.

## Cost

The database is the only part that bills while idle. Both apps scale to zero, so the first request after a quiet spell takes a few seconds. Check current prices for the region before running: the database server and the registry are the two fixed monthly charges.

## Remove it

```bash
az group delete --name itinerary-docs-development
```

That deletes the database and its backups along with everything else in the group.
