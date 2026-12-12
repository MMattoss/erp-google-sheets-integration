# GestãoClick ERP Integration

My first freelance software project, independently developed in September 2023 and originally deployed on Render.

The application was built to automate data synchronization between GestãoClick ERP and Google Sheets, consolidating sales and service orders from multiple business units while using MongoDB to track imported records and prevent duplicates.

## Features

- Integration with the GestãoClick REST API.
- Paginated data retrieval and processing.
- Synchronization of sales, service orders, products and services.
- Support for multiple business units.
- MongoDB-based duplicate prevention.
- Scheduled synchronization every three minutes.
- Daily data reconciliation, including updates and automatic deletion of outdated records.
- Exponential backoff to handle Google Sheets API rate limits.

## Architecture

```text
GestãoClick ERP
       |
Node.js Integration
       |
       +-- MongoDB
       |   Synchronization state
       |
       +-- Google Sheets
           Business data
```

## Technologies

- JavaScript
- Node.js
- MongoDB Atlas
- Mongoose
- Google Sheets API
- REST APIs
- Node-cron
- Render

## Project Background

As my first freelance project, this application introduced me to practical software engineering challenges involving external APIs, data consistency, scheduled tasks, rate limits and system integration.

It represents an important milestone in my development as a software engineer and helped shape my interest in backend development and integration architecture.

## Disclaimer

This repository is maintained exclusively for portfolio and historical documentation purposes. It is intended to showcase my early work as a software developer, not to serve as a reusable or production-ready application.

The source code is based on the original version deployed in 2023. Credentials, client-specific identifiers and sensitive information have been removed or anonymized, while the original implementation and business logic have been preserved as closely as possible.

Please note that:

- The application is not intended to be installed, executed locally or deployed.
- Dependencies have intentionally been retained at their historical versions and may be outdated, deprecated or contain known vulnerabilities.
- The original external infrastructure and credentials are not provided.
- Architectural limitations, error handling issues and technical debt have been intentionally preserved to reflect my experience and knowledge at the time.
- The sanitized version has not undergone live integration testing.

This project does not reflect my current engineering standards or technical capabilities. Instead, it serves as a record of my professional growth and early experience solving real-world business problems through software.

## Author

**Mateus Mattos** — Sole developer

Freelance project · September 2023
