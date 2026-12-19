# Azure

`provision.sh` puts the same three parts that run locally onto Azure, in a resource group of their own:

| Part | Azure service | Notes |
| --- | --- | --- |
| Database | Azure Database for PostgreSQL Flexible Server | PostgreSQL 16, Burstable `Standard_B2ats_v2`, 32 GiB, 7-day backups, TLS required |
| API | Azure Container Apps | Internal ingress only. Reads `DATABASE_URL` from a Container Apps secret. |
| Web | Azure Container Apps | Public HTTPS. Reaches the API at its internal address inside the environment. |
| Images | Azure Container Registry (Basic) | Built in the cloud from this checkout. The apps pull with a managed identity, so no registry password exists. |

**Status: ran against Azure on 2026-12-18.** The live site served the page, then created, changed and reloaded a trip.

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

The database server, the registry and one always-on copy of each app are the fixed monthly charges. Check current prices for the region before running. The apps do not scale to zero because waking one took about 25 seconds when measured on 2026-12-18, and the web app only waits 15 seconds for the API.

## Remove it

```bash
az group delete --name itinerary-docs-development
```

That deletes the database and its backups along with everything else in the group.
