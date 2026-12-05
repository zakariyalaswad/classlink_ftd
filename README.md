# ClassLink — front-end (Angular 20)

| Part | Path | Tech |
|------|------|------|
| Front-end | `d:\classlink\classlink_ftd` | Angular 20, Tailwind, Firebase Google Auth |
| Back-end  | `d:\classlink\classLink`     | Spring Boot 3.4, Spring Security (Firebase Google ID-token JWT), Firebase RTDB |

Angular --(Firebase Google ID token)--> Spring Boot REST API --> Firebase Realtime Database

## Prerequisites (Firebase console, project `claink-b3eb5`)
1. Authentication > Sign-in method > enable **Google**.
2. Authentication > Settings > Authorized domains > add `localhost` and your production frontend domain.
3. Realtime Database > configure database URL and secret on the backend.

## Run
- Back-end: `./mvnw spring-boot:run` (port 8081, JDK 17+). `./mvnw test` runs the backend test suite.
- Front-end: `npm install && npm start` -> http://localhost:4200

## Routes
`/`, `/login`, `/home`, `/classes`, `/classes/:id`, `/calendar`, `/archived`, `/notifications`, `/settings`
