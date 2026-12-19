# Host public forms on a custom domain

An organization can serve public forms at an address such as `https://surveys.example.org/equipment` instead of `https://forms.example.org/f/team/equipment`. Use the main WrongForm hostname for administration.

## Configure Caddy

Point DNS for the main hostname and the custom form hostname at the reverse proxy. In production, make Caddy reachable on TCP ports 80 and 443.

```bash
export WRONGFORM_PUBLIC_URL=https://forms.example.org
export WRONGFORM_CADDY_SITE=forms.example.org
export WRONGFORM_CADDY_BIND=0.0.0.0
docker compose -f deploy/docker-compose.yml -f deploy/caddy/docker-compose.yml up -d
```

Caddy manages the main hostname’s certificate directly. For a custom hostname, Caddy first asks WrongForm whether it can issue a certificate. That endpoint listens on internal port 3001. WrongForm allows issuance for active, verified domains. [Caddy on-demand TLS](https://caddyserver.com/docs/caddyfile/options#on_demand_tls)

1. Add the custom hostname in the organization’s **Domains** settings.
2. For DNS verification, publish the displayed value in the `_wrongform-verify.<hostname>` TXT record. For HTTP verification, serve the displayed value as plain text at the `.well-known/wrongform-verify/` URL shown in WrongForm. Serve the HTTP proof from an existing web server before requesting a certificate.
3. Verify the hostname in WrongForm, then visit `https://<hostname>/<form-slug>`. Caddy obtains the certificate on the first request.

For local testing, set `WRONGFORM_CADDY_TLS_ISSUER=internal` to use Caddy’s local certificate authority. The production default is `acme`. [Caddy TLS issuers](https://caddyserver.com/docs/caddyfile/directives/tls)

The bundled proxy uses Caddy's TLS defaults. Port 80 redirects HTML navigation to management and public form pages when the request uses GET or HEAD. The redirect preserves the hostname, path and query string. API clients, uploads, downloads, assets and health checks must call HTTPS directly. Plain HTTP requests for those resources receive a 400 response without a redirect. Certificate automation remains active. After deployment, verify the certificate and browser redirect on the primary hostname and each enabled form hostname. [Caddy TLS defaults](https://caddyserver.com/docs/caddyfile/directives/tls) · [Automatic HTTPS options](https://caddyserver.com/docs/caddyfile/options#auto-https)

Set `WRONGFORM_CADDY_HSTS_INCLUDE_SUBDOMAINS=1` before starting Compose if every subdomain below the primary hostname can use HTTPS for the next year. This applies the primary hostname’s HSTS policy to its subdomains. Check the public HTTPS response for a single `Strict-Transport-Security: max-age=31536000; includeSubDomains` header. Configure HSTS separately for form hostnames outside that domain tree. [HSTS directive reference](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security)

### Verify public TLS certificates

After deploying the public edge, verify each external hostname and port from a client outside the deployment. Include the installation hostname and every enabled custom form hostname. Use an up-to-date PEM bundle of public CA roots from a clean client without installation-specific roots.

```sh
public_host=forms.example.com
public_port=443
public_ca_bundle=/path/to/public-ca-bundle.pem
openssl s_client -connect "$public_host:$public_port" -servername "$public_host" \
  -verify_hostname "$public_host" -verify_return_error -CAfile "$public_ca_bundle" \
  -no-CApath -no-CAstore -brief </dev/null
```

Record the hostname, port, time and successful verification for each deployment. This works with OpenSSL 3 and checks the certificate presented for the requested hostname against the supplied trust bundle. [OpenSSL verification options](https://docs.openssl.org/3.5/man1/openssl-s_client/#options) · [Caddy certificate issuance](https://caddyserver.com/docs/automatic-https#overview)

### Preserve client addresses for rate limits

When Caddy receives public traffic directly, give its container a stable address on the private Compose network. For a new Compose network, choose an unused subnet. Save this example as `caddy-network.yml`.

```yaml
services:
  caddy:
    networks:
      default:
        ipv4_address: 172.30.250.10
networks:
  default:
    ipam:
      config:
        - subnet: 172.30.250.0/24
```

```bash
export WRONGFORM_SECURITY_TRUSTED_PROXIES='["172.30.250.10"]'
docker compose -f deploy/docker-compose.yml -f deploy/caddy/docker-compose.yml -f caddy-network.yml up -d
```

Keep the list scoped to controlled proxy addresses. With the default empty list, requests forwarded through Caddy share the proxy's IP-based rate limit. Caddy sets `X-Forwarded-For` at the public edge. Deployments with another proxy in front of Caddy need to configure that additional trust explicitly. [Caddy forwarding headers](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#defaults)

### Encrypt the Caddy upstream connections

The base Compose deployment uses HTTP on the private container network. To use HTTPS on both the application and certificate-permission connections, issue a PEM server certificate with DNS subject alternative name `app` from your private CA. Provide the serving certificate and any intermediate certificates in one PEM file, the matching unencrypted PEM key in a separate protected file, and the trusted CA certificate in a third file. Make the key readable to the app process, which runs as UID 1000 in the bundled image.

Use the same Compose files for startup and future updates.

```sh
export WRONGFORM_UPSTREAM_CA_FILE=/path/to/private-ca.crt
export WRONGFORM_UPSTREAM_CERT_FILE=/path/to/app-chain.crt
export WRONGFORM_UPSTREAM_KEY_FILE=/path/to/app.key
docker compose -f deploy/docker-compose.yml \
  -f deploy/caddy/docker-compose.yml -f deploy/caddy/upstream-tls.yml up -d --wait
```

Caddy verifies the private CA and the name `app` before forwarding either request. Public certificates still use the configured Caddy issuer. Replace the mounted files and recreate the app and Caddy containers when rotating the certificate or CA. [Caddy upstream TLS](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#the-http-transport)

## Configure Nginx

Add the verified hostname to a server block and configure its certificate in Nginx. Preserve the request’s original host and enable WrongForm’s custom host routing with `WRONGFORM_DOMAIN_TLS_PORT=3001`. Keep that port on the internal network. [Nginx proxy headers](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)

```nginx
server {
    listen 443 ssl;
    server_name surveys.example.org;
    ssl_certificate /etc/nginx/certs/surveys/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/surveys/privkey.pem;

    location / {
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_pass http://app:3000;
    }
}
```

## Configure Traefik

Add a router for the verified hostname and configure a certificate resolver in Traefik. Forward the original host and enable WrongForm’s custom host routing with `WRONGFORM_DOMAIN_TLS_PORT=3001`. [Traefik HTTP services](https://doc.traefik.io/traefik/reference/routing-configuration/http/load-balancing/service/)

```yaml
http:
  routers:
    wrongform-surveys:
      rule: "Host(`surveys.example.org`)"
      entryPoints: [websecure]
      service: wrongform
      tls:
        certResolver: letsencrypt
  services:
    wrongform:
      loadBalancer:
        passHostHeader: true
        servers:
          - url: http://app:3000
```
