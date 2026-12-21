# Travel Pages

Build a shared itinerary, drag stops between days and chat with your group. Everyone sees edits in real time.

**[Explore four days in Kyoto](https://itinerary-web.blackbush-234f04fb.westus3.azurecontainerapps.io/example)** and select **Play trip** to follow the route on the map.

Start with a blank trip, import JSON or ask Travelbot to draft a plan. It can check current information, cite sources and propose changes for your approval.

Share saved trips only with your group. Anyone with the link can edit or delete the trip.

## Run locally

```sh
docker compose --profile app up --build
```

Open [localhost:3000](http://localhost:3000). Docker starts Fastify and PostgreSQL. Editing, collaboration and PDF export work without Azure keys.

## Documentation

[Trip guide](docs/guide.md) · [Development](docs/development.md) · [Architecture and API](docs/architecture.md) · [Operations and evals](docs/operations.md) · [Azure deployment](infra/azure/README.md)
