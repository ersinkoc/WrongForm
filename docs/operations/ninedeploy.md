# Deploy WrongForm with NineDeploy

[NineDeploy](https://github.com/ninedeploy/ninedeploy) builds the `Dockerfile` in this repository and runs WrongForm as one container next to a PostgreSQL database that it manages. The container creates its own keys, prepares the database and applies migrations each time it starts.

You need a `linux/amd64` server with NineDeploy and a hostname whose DNS record points at the server. The installation was tested with NineDeploy 0.24.4 and a 6 GB memory limit for Docker. The first build took about three minutes.

## Install

1. **Create the database.** Open **New**, choose PostgreSQL and name it `wrongform-db`. Use it only for WrongForm. The name matters: [`.ninedeploy.yml`](../../.ninedeploy.yml) connects this database to the service.
2. **Start a service from Git.** Open **New** again, choose a Git repository and enter `https://github.com/ersinkoc/WrongForm` with branch `main`.
3. **Fill in the Runtime step.** Do not use **Quick Deploy**, because it skips this step.

   | Field | Value |
   | --- | --- |
   | Container Port | `3000` |
   | Persistent Volume Mount | `/var/lib/wrongform` |
   | Healthcheck Path | `/readyz` |

   The volume holds the master key, the setup key and uploaded files. The container refuses to start without it.
4. **Fill in the Environment step.**

   ```sh
   WRONGFORM_PUBLIC_URL=https://forms.example.org
   WRONGFORM_SECURITY_TRUSTED_PROXIES=["172.16.0.0/12"]
   ```

   The second value lets WrongForm read the respondent's address from Traefik. Without it, all respondents share one rate limit. If your Docker networks use other addresses, enter their range instead. `docker network inspect nd-svc-<service slug>` shows it.
5. **Deploy**, then add the domain `forms.example.org` with HTTPS in the service's **Domains** tab.
6. **Create the administrator.** Open the service's **Terminal** tab and read the setup key.

   ```sh
   cat /var/lib/wrongform/setup-key
   ```

   Open `https://forms.example.org/admin/`, enter the key and enroll an authenticator app.

## Add email

Invitations and sign-in links need SMTP. Add these variables and deploy again.

```sh
WRONGFORM_SMTP_URL=smtps://user:password@smtp.example.org:465
WRONGFORM_SMTP_FROM=forms@example.org
```

Other settings are listed in the [self-hosting guide](self-hosting.md).

## Update

Deploy again to build the latest commit, or add a webhook to deploy on every push. The new container applies migrations before it takes traffic. Back up first: a rollback in NineDeploy restores the previous image and leaves the database as it is.

## Back up

Back up both parts, and keep a copy on another machine.

- The `wrongform-db` database, with a NineDeploy backup schedule.
- The service's volume, listed in its **Volumes** tab. Stored secrets cannot be decrypted without the master key in it.

## Problems

A container that cannot start writes the reason to the deploy log.

| Code | What to do |
| --- | --- |
| `config.volume_missing` | In the **Volumes** tab, attach a new volume at `/var/lib/wrongform` and deploy again. |
| `config.database_url` | Create `wrongform-db`, or attach your PostgreSQL database to the service as `DATABASE_URL`. |
| `config.public_url` | Set `WRONGFORM_PUBLIC_URL` to the full address without a path. |
| `config.master_key_missing` | The database belongs to an existing installation, but this volume is new. Attach the original volume or restore it. |

## Limits

PDF documents need the separate renderer, which this setup does not include. Use the [Compose installation](self-hosting.md#install-on-a-server) if you generate PDFs. Run one replica, because uploads are stored in the service's volume.

## Run the container without NineDeploy

Any host with Docker can run the same image. Give it a PostgreSQL URL whose user is a superuser, because the first start creates the database roles.

```sh
docker build -t wrongform:local .
docker run -d --name wrongform --restart unless-stopped -p 127.0.0.1:3000:3000 \
  -v wrongform:/var/lib/wrongform \
  -e DATABASE_URL='postgres://user:password@db.example.org:5432/wrongform' \
  -e WRONGFORM_PUBLIC_URL=http://localhost:3000 \
  wrongform:local
```
