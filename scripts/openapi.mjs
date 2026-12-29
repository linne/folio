// JSON is a YAML 1.2 subset. Generate the checked-in contract from the same
// input schemas as the HTTP routes and tools, without a runtime YAML parser.
import fs from "node:fs";
import assert from "node:assert/strict";
import { z } from "zod";
import {
  parameters,
  descriptions,
  output,
  responses,
} from "../server/contract.ts";
const { version } = JSON.parse(fs.readFileSync("package.json"));
function json(schema) {
  const { $schema, ...body } = z.toJSONSchema(schema, {
    target: "draft-2020-12",
    io: "input",
  });
  return body;
}
const response = (name, description) => ({
  description,
  content: {
    "application/json": { schema: { $ref: "#/components/schemas/" + name } },
  },
});
const paths = {};
for (const [path, operationId, method, param] of [
  ["/books", "search_books", "get"],
  ["/books/{id}", "get_book_details", "get", "book_id"],
  ["/acquisitions", "acquire_book", "post"],
  ["/books/{id}/send-to-kindle", "send_book_to_kindle", "post", "book_id"],
  ["/jobs/{job_id}", "get_job_status", "get", "job_id"],
]) {
  const schema = json(parameters[operationId]),
    post = method === "post";
  const op = {
    operationId,
    description: descriptions[operationId],
    parameters: [],
    responses: {
      [post ? "202" : "200"]: response(
        output[operationId],
        post ? "Accepted for asynchronous processing" : "Success",
      ),
      ...Object.fromEntries(
        Object.entries({
          401: "Missing or invalid token",
          403: "Origin or provider disabled",
          404: "Not found or expired",
          409: "Duplicate or busy",
          422: "Invalid request or incompatible format",
          429: "Rate limit",
          503: "Integration unavailable",
        }).map(([status, message]) => [status, response("Error", message)]),
      ),
    },
  };
  for (const [name, shape] of Object.entries(schema.properties)) {
    if (name === param) {
      op.parameters.push({
        in: "path",
        name: name === "book_id" ? "id" : name,
        required: true,
        schema: shape,
      });
      delete schema.properties[name];
      schema.required = schema.required.filter((k) => k !== name);
    } else if (!post)
      op.parameters.push({ in: "query", name, required: false, schema: shape });
  }
  if (post)
    op.requestBody = {
      required: !param,
      content: { "application/json": { schema } },
    };
  paths[path] = { [method]: op };
}
const doc = {
  openapi: "3.1.0",
  info: { title: "Folio private API", version },
  servers: [{ url: "/api/v1" }],
  security: [{ bearer: [] }],
  paths,
  components: {
    securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
    schemas: Object.fromEntries(
      Object.entries(responses).map(([k, v]) => [k, json(v)]),
    ),
  },
};
const path = "docs/openapi.yaml",
  content = JSON.stringify(doc, null, 2) + "\n";
if (process.argv.includes("--check"))
  assert.equal(
    fs.readFileSync(path, "utf8"),
    content,
    "Rebuild the contract using node scripts/openapi.mjs",
  );
else fs.writeFileSync(path, content);
