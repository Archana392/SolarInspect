# SolarInspect
### Intelligent Solar Cell Defect Detection and Quality Assessment System

SolarInspect is an AI-powered web application designed to analyse Electroluminescence (EL) images of solar cells, identify potential defects, assess cell quality, and maintain inspection records. The system also supports historical inspection comparison to monitor defect progression over time.

## Project Overview

SolarInspect aims to simplify the solar cell inspection process through image-based analysis and an integrated quality assessment workflow.

Users can upload EL images, analyse potential defects, review quality assessment results, maintain inspection history, compare repeated inspections of the same solar cell, and generate PDF reports.

## Problem Statement

Manual solar cell inspection can be time-consuming and may make it difficult to consistently identify defects and monitor their progression across repeated inspections.

SolarInspect addresses this challenge by providing a centralised platform for EL image analysis, defect identification, quality assessment, and historical inspection tracking.

## Objectives

- Analyse Electroluminescence images of solar cells.
- Identify potential defects such as microcracks, cracks, finger interruptions, and inactive regions.
- Assess solar cell quality based on inspection results.
- Maintain inspection records for future reference.
- Compare previous and current inspections to monitor defect progression.
- Generate downloadable PDF inspection reports.

## Key Modules

1. **Dashboard:** Displays inspection statistics, defect distribution, quality grades, and inspection trends.
2. **EL Image Upload and Analysis:** Allows users to upload EL images and enter solar cell details.
3. **Defect Detection:** Identifies and displays potential defects detected during image analysis.
4. **Quality Assessment:** Evaluates solar cell condition and assigns quality grades based on inspection results.
5. **Defect Progression Tracking:** Compares previous and current inspections of the same cell to monitor changes.
6. **Inspection History:** Stores and displays previous inspection records.
7. **PDF Report Generation:** Generates downloadable reports containing inspection details and analysis results.

## Technology Stack

### Frontend
- React 19
- TypeScript
- Vite
- Tailwind CSS
- Recharts
- Lucide React
- Motion

### Backend
- Node.js
- Express.js
- TypeScript
- tsx

### Database
- MySQL 8.0
- mysql2

### AI and Image Analysis
- Google Gemini API
- Image preprocessing and analysis utilities
- Canvas-based image processing

### Other Tools
- jsPDF for PDF report generation
- Git and GitHub for version control
- Visual Studio Code

## System Architecture

The application follows a frontend-backend-database architecture.

1. The React frontend provides the user interface for image uploads, analysis results, dashboards, and reports.
2. The Express.js backend handles API requests, image processing workflows, AI analysis requests, and database operations.
3. The Gemini API is used for image analysis.
4. MySQL stores inspection records, defect information, and rule-check results.
5. The frontend retrieves stored inspection data through backend APIs.

## Application Workflow

1. Upload an EL image of a solar cell.
2. Enter the corresponding cell identification details.
3. Submit the image for analysis.
4. Review the detected potential defects.
5. View the quality assessment and grade.
6. Save and access the inspection record.
7. Compare multiple inspections using the same Cell ID.
8. Generate a PDF inspection report.

## Project Structure

```text
SolarInspect/
│
├── public/
│
├── server/
│   ├── db.ts
│   └── imageStorage.ts
│
├── src/
│   ├── assets/
│   │   └── images/
│   ├── components/
│   │   ├── DashboardView.tsx
│   │   ├── UploadInspectionView.tsx
│   │   ├── ElImageAnnotator.tsx
│   │   ├── QualityAssessmentPanel.tsx
│   │   ├── ProgressionTrackingView.tsx
│   │   ├── InspectionHistoryView.tsx
│   │   └── ReportsView.tsx
│   ├── data/
│   ├── services/
│   ├── types/
│   ├── utils/
│   ├── App.tsx
│   ├── index.css
│   └── main.tsx
│
├── .env.example
├── .gitignore
├── index.html
├── package.json
├── server.ts
├── tsconfig.json
└── vite.config.ts
```

## Installation and Setup

### Prerequisites

- Node.js
- npm
- MySQL Server 8.0 or compatible
- Google Gemini API key

### 1. Clone the Repository

```bash
git clone https://github.com/Archana392/SolarInspect.git
```

### 2. Navigate to the Project

```bash
cd SolarInspect
```

### 3. Install Dependencies

```bash
npm install
```

### 4. Configure Environment Variables

Create a `.env` file in the project root using `.env.example` as a reference.

Configure the following variables with your own local values:

```env
APP_URL=http://localhost:3000

MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=root
MYSQL_PASSWORD=your_mysql_password
MYSQL_DATABASE=solarinspect

GEMINI_API_KEY=your_gemini_api_key
```

**Important:** Never commit your `.env` file or expose your API keys and database credentials.

### 5. Create the Database

Create a MySQL database named:

```sql
CREATE DATABASE solarinspect;
```

The application initializes its required tables through its database initialization logic.

### 6. Start the Application

```bash
npm run dev
```

Open the application at:

http://localhost:3000

## Database

SolarInspect uses MySQL to maintain inspection information.

The current database includes tables for:

- `inspections`
- `inspection_defects`
- `inspection_rule_checks`

These tables support inspection records, associated defect information, and quality assessment rule checks.

## Key Features

- EL image upload and analysis.
- AI-assisted potential defect identification.
- Solar cell quality assessment.
- Inspection record persistence.
- Historical inspection management.
- Same-cell inspection comparison.
- Defect progression visualisation.
- PDF report generation.
- Dashboard statistics and visualisations.

## Future Enhancements

- Integration of a validated specialised solar-cell defect detection model.
- Evaluation using labelled EL image datasets.
- Improved defect localisation and classification.
- Cloud-based image storage.
- Production deployment and authentication.
- Advanced analytics and predictive defect progression.

## Current Project Status

The frontend, Express.js backend, MySQL integration, inspection history, and PDF reporting workflows have been implemented and tested locally.

AI-based defect analysis is integrated through the Gemini API. Detection reliability and quality grading require further evaluation using labelled, genuine EL image datasets before industrial use.
