<!--
  Licensed to the Apache Software Foundation (ASF) under one
  or more contributor license agreements.  See the NOTICE file
  distributed with this work for additional information
  regarding copyright ownership.  The ASF licenses this file
  to you under the Apache License, Version 2.0 (the
  "License"); you may not use this file except in compliance
  with the License.  You may obtain a copy of the License at

    https://www.apache.org/licenses/LICENSE-2.0

  Unless required by applicable law or agreed to in writing,
  software distributed under the License is distributed on an
  "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
  KIND, either express or implied.  See the License for the
  specific language governing permissions and limitations
  under the License.
-->

# Customizing the navigation menu

## What it is for

The menu lists every area of the app, and not every deployment needs all of them. A hosting
provider can hide Topology, Setup and Configuration from tenants who can't use them, rename
"Design Docs" to its own term, or move Replication to the top. A team that only browses data can
cut the menu down to the few entries it uses.

You do that with one JSON file, `nav-config.json`, served next to `index.html`. It can rename,
reorder and hide menu items. Edit it and reload the browser: there is no rebuild and no CouchDB
restart.

What it can't change: **Home** (always first), **Logout** (always last), and the **News** and
**Documentation** links at the bottom of the menu. Icons and paths are fixed too, and you can't
add links of your own.

This page assumes the app is already installed. If it isn't, start with
[Installing Couch Companion UI](install.md).

## Where the file lives

Every release ships `nav-config.json` in the bundle root, next to `index.html`:

```json
{ "version": 1, "items": {} }
```

That file changes nothing. It is there to show you where your own copy goes. Deleting it also
gives you the default menu, but then the app logs a warning on every start, so keep the empty file
rather than deleting it.

The app asks for the file relative to the page, so it is always at `<app URL>/nav-config.json`:

| Install mode | File | URL |
| --- | --- | --- |
| Container image | `/opt/couchdb/share/www/nav-config.json`, inside the container | `http://<host>:5984/_utils/nav-config.json` |
| Drop-in (`/_utils/`) | CouchDB's `share/www/nav-config.json` | `http://<host>:5984/_utils/nav-config.json` |
| SPA | next to `index.html` on the static host | `<app URL>/nav-config.json` |

To check what is actually served, fetch it:

    curl -s http://127.0.0.1:5984/_utils/nav-config.json

You should get your JSON back. If you get HTML, see
[A host that answers with `index.html`](#a-host-that-answers-with-indexhtml).

### Container image

The image already contains the shipped empty file. Anything you change inside a running container
is lost when you recreate it, so mount your own copy over the shipped one instead:

    docker run -d --name couch-companion -p 5984:5984 \
      -e COUCHDB_USER=admin -e COUCHDB_PASSWORD=<choose one> \
      -v couchdb_data:/opt/couchdb/data \
      -v ./nav-config.json:/opt/couchdb/share/www/nav-config.json:ro \
      ghcr.io/hcl-tech-software/couch-companion:latest

The same with Compose:

```yaml
services:
  couchdb:
    image: ghcr.io/hcl-tech-software/couch-companion:latest
    ports:
      - "5984:5984"
    environment:
      COUCHDB_USER: admin
      COUCHDB_PASSWORD: <choose one>
    volumes:
      - couchdb_data:/opt/couchdb/data
      - ./nav-config.json:/opt/couchdb/share/www/nav-config.json:ro

volumes:
  couchdb_data:
```

Before you start it:

- **Create the file first.** If `./nav-config.json` doesn't exist on the host, Docker creates an
  empty *directory* with that name and mounts that instead.
- **Make it world-readable** (`chmod 644 nav-config.json`). CouchDB runs as its own `couchdb`
  user inside the container.
- If your Docker rejects the relative path, use `"$PWD/nav-config.json"` instead.

Edit the file on the host and reload the browser. The mount also survives image upgrades: a
`docker rm` and a `docker run` with the same `-v` line keeps your menu.

### Drop-in (`/_utils/`)

The file sits in CouchDB's `share/www` directory, next to `index.html`. With the default prefix
that is `/opt/couchdb/share/www/nav-config.json`. [Drop-in install](install.md#drop-in-install-_utils)
explains how to find the directory for a package install.

On a server:

    sudo cp nav-config.json /opt/couchdb/share/www/nav-config.json
    sudo chmod 644 /opt/couchdb/share/www/nav-config.json

In a CouchDB container (replace `couchdb` with your container name):

    docker cp nav-config.json couchdb:/opt/couchdb/share/www/nav-config.json

CouchDB reads these files from disk on every request, so it needs no restart.

### SPA

Put the file next to `index.html` on your static host. If the app is at
`https://apps.example.com/couch/`, the file must answer at
`https://apps.example.com/couch/nav-config.json`.

## File format

```json
{
  "version": 1,
  "items": {
    "replication": { "order": 0 },
    "design-docs": { "label": "Functions" },
    "topology": { "disabled": true },
    "setup": { "disabled": true },
    "configuration": { "disabled": true }
  }
}
```

- **`version`** (required): the number `1`. If it is missing or has any other value, including the
  string `"1"`, the app ignores the whole file and logs a warning.
- **`items`** (optional): an object keyed by nav item id (see [Nav item ids](#nav-item-ids)).
  Leave it out, or leave it empty, and nothing changes. If it isn't an object, the app uses the
  default menu and logs a warning.
- Each entry in `items` is an object with any of these keys:
  - **`label`**: a string that isn't blank. The text in the menu and in the page header.
  - **`order`**: a number, such as `0`, `3`, `-1` or `2.5`. Lower numbers come first. A number in
    quotes, like `"3"`, is rejected.
  - **`disabled`**: `true` hides the item from the menu. `false` (the default) shows it.

Each field is checked on its own. An invalid field is dropped with a warning and the item keeps
its default for that field; the valid fields next to it still apply. For example,
`{ "label": "", "order": 5 }` still sets the item's order to 5 and keeps its built-in label.

Anything else is ignored with a warning, and the rest of the file still applies:

- an id that isn't in the table below;
- a key the format doesn't know, at the top level or inside an item (such as `"icon"`);
- an entry that isn't an object (such as `"topology": true`).

JSON has no comments, so a `//` line makes the whole file invalid. A key such as `"_comment"` is
ignored, but it logs an "unknown key" warning on every load.

## Nav item ids

| id | Default label | Default order |
| --- | --- | --- |
| `topology` | Topology | 1 |
| `databases` | Databases | 2 |
| `setup` | Setup | 4 |
| `active-tasks` | Active Tasks | 5 |
| `configuration` | Configuration | 6 |
| `design-docs` | Design Docs | 8 |
| `version-control` | Version Control | 9 |
| `replication` | Replication | 30 |
| `identity-providers` | Identity Providers | 35 |
| `users` | Users | 36 |
| `banners` | Banners | 38 |

Ids are lowercase and stable: they are what your file is keyed on, so they don't change when a
label does. A test checks this table against the code, so it matches the release you are reading
it in.

## Recipes

Each recipe is a complete file. Copy it into `nav-config.json` and reload the browser.

### Hide admin-only areas from tenants

```json
{
  "version": 1,
  "items": {
    "topology": { "disabled": true },
    "setup": { "disabled": true },
    "configuration": { "disabled": true }
  }
}
```

This tidies the menu. It does not stop anyone from opening those pages; see
[Hiding is not access control](#hiding-is-not-access-control).

### Rename items

```json
{
  "version": 1,
  "items": {
    "design-docs": { "label": "Functions" },
    "databases": { "label": "Collections" }
  }
}
```

The new label appears in the menu and as the page title in the header.

### Move an item to the top

```json
{
  "version": 1,
  "items": {
    "replication": { "order": 0 }
  }
}
```

Home always stays first, so Replication lands directly below it. Any number below the lowest
default order works; `0` is enough today. To move an item to the bottom instead (just above
Logout), give it a number above the highest one, such as `100`. You only need to list the items
you move: the rest keep their default orders.

### Return to the defaults

Put the shipped file back:

```json
{ "version": 1, "items": {} }
```

Deleting the file works too, but then every start logs a
`could not load <url>: HTTP <status>` warning. On a host that answers missing files with
`index.html`, you get an `is not valid JSON` warning instead.

## How it behaves

- **Changes apply on browser reload.** The app reads the file once, at start-up. A tab that is
  already open keeps its menu until you reload it. No rebuild, no CouchDB restart.
- **The browser doesn't serve a stale copy.** The app asks for the file with `cache: 'no-cache'`,
  so the browser checks with the server on every load.
- **It never stops start-up.** The app requests the file as soon as the page loads, alongside the
  login check, so normally it adds no delay. If the server is slow to answer, the first page waits
  for it, but never more than 2 seconds. A missing file (404), a network error, a timeout or
  invalid JSON each log a warning, and the app shows the default menu.
- **Items not in the file keep their defaults.** Items are sorted by `order`. Items with the same
  `order` keep their built-in order (the order of the table above).
- **New releases add items with their defaults.** An older file never breaks and never hides a
  new item. If you hide items from tenants, check each release for new menu items, because they
  show up in everyone's menu until you add them to the file.
- **Renamed labels are used everywhere the label appears**: in the menu and in the page header.
- **Hidden items still open by URL**, and their header still shows their label (renamed or not).

### Console warnings

Every problem logs one warning per page load in the browser console, starting with
`[nav-config]`. Type `[nav-config]` into the console's filter box to see only these. A valid file
logs no warnings.

When the file can't be loaded (the first four rows below), the warning ends with
"Using the default menu." Each warning contains one of these phrases, so you can search for it:

| Warning contains | What it means |
| --- | --- |
| `could not load <url>: HTTP <status>` | The server answered with an error, such as 404 when the file isn't there. |
| `could not load <url>: no answer within 2000 ms` | No answer within 2 seconds. |
| `could not load <url>: <error message>` | A network error, for example the server is unreachable. |
| `<url> is not valid JSON` | The file has a syntax error, or the server sent something else (often `index.html`). |
| `must contain a JSON object` | The file is valid JSON but not an object, for example `[]` or `null`. |
| `"version" must be 1` | `version` is missing, another number, or a string. The whole file is ignored. |
| `"items" must be an object` | `items` is a list or a value. The default menu is used. |
| `unknown key "<key>"` | A top-level key other than `version` and `items`. Ignored. |
| `unknown item id "<id>"` | The id isn't in the [table](#nav-item-ids). Ignored. |
| `item "<id>" must be an object` | The entry is a value instead of `{ … }`. Ignored. |
| `item "<id>": "label" must be a non-empty string` | Empty or blank label. The default label stays. |
| `item "<id>": "order" must be a number` | `order` isn't a number, for example `"3"`. The default order stays. |
| `item "<id>": "disabled" must be true or false` | `disabled` isn't a boolean, for example `"yes"`. The item stays visible. |
| `item "<id>": unknown key "<key>"` | A key other than `label`, `order` and `disabled`. Ignored. |

`<url>` is the address the app requested, relative to the page.

## Before you rely on it

### Hiding is not access control

> **`disabled` only hides a menu entry. It protects nothing.** The page still opens when someone
> types or bookmarks its URL (for example `#/topology`), and its header still shows its label.
> What a user can see and change is decided by CouchDB: server admin rights, and each database's
> `_security` admins and members. If a tenant must not reach something, take the permission away
> in CouchDB. Hiding the menu entry is only tidying.

The file itself is public, too: anyone who can load the app can read `<app URL>/nav-config.json`
and see what you hid.

### Upgrades overwrite the file

A drop-in or SPA upgrade that replaces the whole directory **overwrites** `nav-config.json` with
the shipped empty one. The menu quietly goes back to the defaults; the shipped file is valid, so
there is no warning.

Keep your copy outside the bundle (for example in `/etc/couch-companion/` or your deployment
repository) and copy it back after every upgrade:

- **Drop-in on a server**, after unpacking the new tarball:

      sudo cp /etc/couch-companion/nav-config.json /opt/couchdb/share/www/nav-config.json

- **Drop-in in a container**, after copying the new bundle in:

      docker cp /etc/couch-companion/nav-config.json couchdb:/opt/couchdb/share/www/nav-config.json

- **SPA**: copy it into the unpacked bundle before you upload it.
- **Container image**: mount it as shown in [Container image](#container-image). The mount
  survives image upgrades, so there is nothing to copy back.

## Troubleshooting

Start by opening the browser console, filtering it by `[nav-config]`, and reloading the page. The
warning usually names the problem; the [table above](#console-warnings) explains each one.

### The file isn't picked up

**Wrong path.** Open `<app URL>/nav-config.json` in the browser, or fetch it with `curl`. A 404
(`could not load <url>: HTTP 404`) means the file isn't next to `index.html`. In the container
image, check what the container sees:

    docker exec couch-companion cat /opt/couchdb/share/www/nav-config.json

If that says `Is a directory`, the host file didn't exist when the container started, so Docker
created a directory in its place. Remove the container and that empty directory on the host,
create the file, and start the container again.

**Cached response.** The browser itself always checks for a newer copy. A CDN or caching proxy in
front of a static host may still answer with the old one until its cache expires. Compare what
`curl` returns with your file, and purge the CDN cache if they differ.

A single-file bind mount can look like a stale cache too. Some editors save by writing a new file
and renaming it over the old one, and the container keeps seeing the old file. Write the file in
place instead (`cat edited.json > nav-config.json`), or restart the container, which also
restarts CouchDB.

**A Content-Security-Policy that leaves out `'self'`.** In an SPA install, a CSP on your own host
whose `connect-src` names only the CouchDB origin (for example
`connect-src https://couch.example.com`) lets the app reach CouchDB but blocks its request for
`nav-config.json`, which lives on the app's own origin. The warning reads
`could not load <url>: Failed to fetch`, and the console also shows the CSP violation. Add
`'self'` to `connect-src`: `connect-src 'self' https://couch.example.com`.

**Invalid JSON** (`<url> is not valid JSON`). Usual causes: a trailing comma, a comment, single
quotes, or a missing quote around a key. Check the file locally:

    python3 -m json.tool nav-config.json

It prints the file back if it is valid, and the line and column of the first error if not.

### A host that answers with `index.html`

Many static hosts, and SPA rewrite rules such as nginx's `try_files $uri /index.html`, answer a
request for a missing file with `index.html` and status 200. The app then logs
`<url> is not valid JSON`, even though you never wrote any JSON. Check:

    curl -s <app URL>/nav-config.json | head -c 100

If the output starts with `<!DOCTYPE html>`, the file is missing on the host. Upload it next to
`index.html`. Couch Companion uses hash routing, so it doesn't need that rewrite rule at all.

### The whole file is ignored

- `"version" must be 1`: `version` is missing or isn't the number `1`. `"version": "1"` (a
  string) doesn't count.
- `must contain a JSON object`: the file holds a list, `null`, a string or a number.
- `"items" must be an object`: `items` is a list (`[ ]`) instead of an object (`{ }`).

### An item id isn't recognised

`unknown item id "<id>"` means the id isn't one of those in the [table](#nav-item-ids). Usual
causes:

- a typo, or a capital letter (ids are all lowercase, with hyphens: `design-docs`);
- the label or the path used instead of the id (`"Design Docs"` or `"/databases"`);
- an item that doesn't exist in the release you are running.

The other entries in the file still apply.

### A hidden page still opens

That is by design: `disabled` only hides the menu entry. See
[Hiding is not access control](#hiding-is-not-access-control).

## For developers

`public/nav-config.json` is the source of the shipped file; the build copies it into the bundle
root. Editing it while `npm run dev` runs takes effect on the next reload.

With `CCA_DEV_COUCH` set, the dev server's CouchDB forwarder (`couchForward` in `vite.config.ts`)
lists the files in `public/` once, at start-up, and forwards every other path to CouchDB. A file
you add to `public/` later is forwarded to CouchDB, and fails there, until you restart
`npm run dev`.

The id table on this page is checked against the code by `test/nav-config-docs.test.ts`. When you
add, rename or reorder a nav item, update the table in the same change.
