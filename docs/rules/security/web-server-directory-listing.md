---
id: web-server-directory-listing
title: web-server-directory-listing
description: "An Nginx or Apache config turns on directory listing (autoindex on or Options Indexes)."
checker: security
group: "Rules"
impact: medium
fixable: manual
---

## What it flags

Nginx `autoindex on;` and Apache `Options Indexes`, `Options +Indexes` or `Options All` without `-Indexes`. Folder listings reveal backups, build artifacts and files nobody linked to. Read from `nginx.conf`, `httpd.conf`, `apache2.conf`, `.htaccess` and `*.conf` files under `nginx/`, `conf.d/`, `sites-available/`, `sites-enabled/`, `apache2/` or `httpd/`.

Review folders that are meant to be browsed, such as a public download mirror, and keep the listing when it is intended.

```nginx
location /files/ {
  autoindex off;
}
```

No automatic fix: a human decides.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "web-server-directory-listing": "off" }
}
```
