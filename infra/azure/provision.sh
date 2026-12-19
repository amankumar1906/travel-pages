#!/usr/bin/env bash
#
# Creates or updates this project's Azure resources, in a resource group of
# its own. Nothing outside that group is read or changed.
#
#   az login
#   infra/azure/provision.sh            # asks before creating anything
#   infra/azure/provision.sh --yes      # no question
#
# What it makes:
#   - Azure Database for PostgreSQL Flexible Server (PostgreSQL 16, Burstable)
#   - Azure Container Registry, with both images built in the cloud
#   - Azure Container Apps: the API (internal only) and the web app (public HTTPS)
#
# Running it again rebuilds the images, rolls both apps to them and rotates
# the database password. The password is generated here, handed straight to
# Azure as a Container Apps secret, and never printed or written to disk.
#
# Settings, all optional:
#   AZURE_SUBSCRIPTION  subscription id (default: the one `az` is set to)
#   AZURE_LOCATION      region (default: westus3)
#   AZURE_GROUP         resource group (default: itinerary-docs-development)
#   AZURE_PG_SKU        database size (default: Standard_B2ats_v2)

set -euo pipefail

cd "$(dirname "$0")/../.."

SUBSCRIPTION="${AZURE_SUBSCRIPTION:-$(az account show --query id --output tsv)}"
LOCATION="${AZURE_LOCATION:-westus3}"
GROUP="${AZURE_GROUP:-itinerary-docs-development}"
# Standard_B1ms is listed for westus3 but creating it there is refused with
# SkuNotAvailable on this subscription. B2ats_v2 costs about the same.
PG_SKU="${AZURE_PG_SKU:-Standard_B2ats_v2}"

# Server and registry names are global across Azure, so they carry the first
# block of the subscription id to stay unique.
SUFFIX="${SUBSCRIPTION%%-*}"
PG_SERVER="itinerary-docs-${SUFFIX}-pg"
REGISTRY="itinerarydocs${SUFFIX}"
ENVIRONMENT="itinerary-docs"
PULL_IDENTITY="itinerary-docs-pull"
API_APP="itinerary-api"
WEB_APP="itinerary-web"
PG_ADMIN="itinerary"
PG_DATABASE="itinerary"
TAGS=(app=ItineraryDocs environment=development)
IMAGE_TAG="$(git rev-parse --short HEAD)"

az account set --subscription "$SUBSCRIPTION"
ACCOUNT_NAME="$(az account show --query name --output tsv)"

cat <<SUMMARY
Subscription    $ACCOUNT_NAME ($SUBSCRIPTION)
Resource group  $GROUP in $LOCATION
Database        $PG_SERVER: PostgreSQL 16, Burstable $PG_SKU, 32 GiB, 7-day backups
Registry        $REGISTRY (Basic)
Apps            $API_APP (internal), $WEB_APP (public HTTPS), one copy of each always on
Images          tag $IMAGE_TAG, built from this checkout
SUMMARY

if [[ "${1:-}" != "--yes" ]]; then
  read -r -p "Create or update these? [y/N] " answer
  [[ "$answer" == "y" || "$answer" == "Y" ]] || { echo "Nothing changed."; exit 1; }
fi

echo "==> Azure CLI extension and resource providers"
az extension show --name containerapp --output none 2>/dev/null ||
  az extension add --name containerapp --only-show-errors
# A subscription has to be registered for each kind of resource once.
for namespace in Microsoft.DBforPostgreSQL Microsoft.ContainerRegistry Microsoft.App \
  Microsoft.OperationalInsights Microsoft.ManagedIdentity; do
  state="$(az provider show --namespace "$namespace" --query registrationState --output tsv)"
  [[ "$state" == "Registered" ]] || az provider register --namespace "$namespace" --wait --output none
done

echo "==> Resource group"
az group create --name "$GROUP" --location "$LOCATION" --tags "${TAGS[@]}" --output none

echo "==> Database"
# Letters and digits only, so the password needs no escaping inside a URL.
PG_PASSWORD="$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 32)"
# A server that already exists gets its new password in the API step, right
# before the API is handed it.
PG_EXISTED=true
if ! az postgres flexible-server show --resource-group "$GROUP" --name "$PG_SERVER" --output none 2>/dev/null; then
  PG_EXISTED=false
  # 0.0.0.0 admits connections from inside Azure only. TLS is always required.
  az postgres flexible-server create --resource-group "$GROUP" --name "$PG_SERVER" \
    --location "$LOCATION" --version 16 --tier Burstable --sku-name "$PG_SKU" \
    --storage-size 32 --backup-retention 7 \
    --admin-user "$PG_ADMIN" --admin-password "$PG_PASSWORD" \
    --public-access 0.0.0.0 \
    --tags "${TAGS[@]}" --yes --output none
fi
# `server create --database-name` only applies to elastic clusters, so the
# database is made on its own.
az postgres flexible-server db show --resource-group "$GROUP" --server-name "$PG_SERVER" \
  --name "$PG_DATABASE" --output none 2>/dev/null ||
  az postgres flexible-server db create --resource-group "$GROUP" --server-name "$PG_SERVER" \
    --name "$PG_DATABASE" --output none
PG_HOST="$(az postgres flexible-server show --resource-group "$GROUP" --name "$PG_SERVER" \
  --query fullyQualifiedDomainName --output tsv)"
DATABASE_URL="postgres://${PG_ADMIN}:${PG_PASSWORD}@${PG_HOST}:5432/${PG_DATABASE}"

echo "==> Registry and images"
az acr show --resource-group "$GROUP" --name "$REGISTRY" --output none 2>/dev/null ||
  az acr create --resource-group "$GROUP" --name "$REGISTRY" --location "$LOCATION" \
    --sku Basic --admin-enabled false --tags "${TAGS[@]}" --output none
REGISTRY_SERVER="${REGISTRY}.azurecr.io"
az acr build --registry "$REGISTRY" --image "itinerary-api:${IMAGE_TAG}" \
  --file apps/api/Dockerfile . --output none
az acr build --registry "$REGISTRY" --image "itinerary-web:${IMAGE_TAG}" \
  --file apps/web/Dockerfile . --output none

echo "==> Identity the apps pull images with"
NEW_IDENTITY=false
if ! az identity show --resource-group "$GROUP" --name "$PULL_IDENTITY" --output none 2>/dev/null; then
  az identity create --resource-group "$GROUP" --name "$PULL_IDENTITY" --location "$LOCATION" \
    --tags "${TAGS[@]}" --output none
  NEW_IDENTITY=true
fi
IDENTITY_ID="$(az identity show --resource-group "$GROUP" --name "$PULL_IDENTITY" --query id --output tsv)"
IDENTITY_PRINCIPAL="$(az identity show --resource-group "$GROUP" --name "$PULL_IDENTITY" --query principalId --output tsv)"
REGISTRY_ID="$(az acr show --resource-group "$GROUP" --name "$REGISTRY" --query id --output tsv)"
az role assignment create --assignee-object-id "$IDENTITY_PRINCIPAL" \
  --assignee-principal-type ServicePrincipal --role AcrPull --scope "$REGISTRY_ID" --output none
# A new role takes a moment to reach the registry. Pulling too early is refused.
if [[ "$NEW_IDENTITY" == true ]]; then sleep 60; fi

echo "==> Container Apps environment"
az containerapp env show --resource-group "$GROUP" --name "$ENVIRONMENT" --output none 2>/dev/null ||
  az containerapp env create --resource-group "$GROUP" --name "$ENVIRONMENT" \
    --location "$LOCATION" --tags "${TAGS[@]}" --output none

# One copy of each app stays running. From zero, the first request waited
# about 25 seconds per app, longer than the web app waits for the API.
# deploy NAME IMAGE INGRESS PORT ENV...
deploy() {
  local name="$1" image="$2" ingress="$3" port="$4"
  shift 4
  if az containerapp show --resource-group "$GROUP" --name "$name" --output none 2>/dev/null; then
    # A new revision every time, so the app restarts and reads a changed
    # secret even when the image tag is the same as before.
    az containerapp update --resource-group "$GROUP" --name "$name" \
      --image "$image" --set-env-vars "$@" --revision-suffix "r$(date +%s)" \
      --min-replicas 1 --max-replicas 2 --output none
  else
    az containerapp create --resource-group "$GROUP" --name "$name" \
      --environment "$ENVIRONMENT" --image "$image" \
      --user-assigned "$IDENTITY_ID" \
      --registry-server "$REGISTRY_SERVER" --registry-identity "$IDENTITY_ID" \
      --ingress "$ingress" --target-port "$port" \
      --cpu 0.25 --memory 0.5Gi --min-replicas 1 --max-replicas 2 \
      --env-vars "$@" --tags "${TAGS[@]}" --output none
  fi
}

echo "==> API"
# Not any earlier: between the password change and the new secret the API
# cannot open database connections, and the image builds take minutes.
if [[ "$PG_EXISTED" == true ]]; then
  az postgres flexible-server update --resource-group "$GROUP" --name "$PG_SERVER" \
    --admin-password "$PG_PASSWORD" --output none
fi
if az containerapp show --resource-group "$GROUP" --name "$API_APP" --output none 2>/dev/null; then
  az containerapp secret set --resource-group "$GROUP" --name "$API_APP" \
    --secrets "database-url=${DATABASE_URL}" --output none
  deploy "$API_APP" "${REGISTRY_SERVER}/itinerary-api:${IMAGE_TAG}" internal 4000 \
    DATABASE_URL=secretref:database-url DATABASE_SSL=require HOST=0.0.0.0 PORT=4000
else
  az containerapp create --resource-group "$GROUP" --name "$API_APP" \
    --environment "$ENVIRONMENT" --image "${REGISTRY_SERVER}/itinerary-api:${IMAGE_TAG}" \
    --user-assigned "$IDENTITY_ID" \
    --registry-server "$REGISTRY_SERVER" --registry-identity "$IDENTITY_ID" \
    --ingress internal --target-port 4000 \
    --cpu 0.25 --memory 0.5Gi --min-replicas 1 --max-replicas 2 \
    --secrets "database-url=${DATABASE_URL}" \
    --env-vars DATABASE_URL=secretref:database-url DATABASE_SSL=require HOST=0.0.0.0 PORT=4000 \
    --tags "${TAGS[@]}" --output none
fi

echo "==> Web"
# The API's address inside the environment. HTTPS on purpose: plain HTTP is
# answered with a redirect, and a redirected POST or PUT loses its body.
API_HOST="$(az containerapp show --resource-group "$GROUP" --name "$API_APP" \
  --query properties.configuration.ingress.fqdn --output tsv)"
deploy "$WEB_APP" "${REGISTRY_SERVER}/itinerary-web:${IMAGE_TAG}" external 3000 \
  "API_URL=https://${API_HOST}"

WEB_HOST="$(az containerapp show --resource-group "$GROUP" --name "$WEB_APP" \
  --query properties.configuration.ingress.fqdn --output tsv)"
echo
echo "Live at https://${WEB_HOST}"
echo "Remove everything with: az group delete --name ${GROUP}"
