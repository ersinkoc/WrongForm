# Özel alan adları

Kuruluşun genel form adresini `https://forms.example.org/f/ekip/talep` yerine `https://anket.example.org/talep` olarak açabilirsiniz. Yönetim ekranı ana WrongForm adresinde çalışır.

## Caddy ile kurulum

Ana hostname için DNS kaydını ters vekile yönlendirin. Özel domain kullanacak kuruluşlar da kendi DNS kayıtlarını aynı vekile yönlendirir. Üretimde Caddy'nin 80 ve 443 portlarına erişebilmesi gerekir.

```bash
export WRONGFORM_PUBLIC_URL=https://forms.example.org
export WRONGFORM_CADDY_SITE=forms.example.org
export WRONGFORM_CADDY_BIND=0.0.0.0
docker compose -f deploy/docker-compose.yml -f deploy/caddy/docker-compose.yml up -d
```

Caddy ana hostname için sertifikayı doğrudan yönetir. Diğer hostname'ler için önce WrongForm'un yalnız iç ağdaki 3001 portunda çalışan izin ucuna sorar. Bu port Compose'da dışarıya açılmaz. İzin kaydı etkin, doğrulanmış ve arşivlenmemiş olmalıdır. [Caddy on-demand TLS](https://caddyserver.com/docs/caddyfile/options#on_demand_tls)

1. Kuruluş ayarlarında özel hostname'i ekleyin.
2. **DNS** ile doğrulamak için `_wrongform-verify.<hostname>` TXT kaydına verilen değeri girin. **HTTP** ile doğrulamak için gösterilen `.well-known/wrongform-verify/` yolunda verilen değeri düz metin olarak sunun. HTTP doğrulaması için yolu sertifika alma adımından önce mevcut web sunucusunda açın.
3. WrongForm'da doğrulamayı çalıştırın. Ardından `https://<hostname>/<form-slug>` adresini ilk kez açtığınızda Caddy sertifikayı hazırlar.

Yerel testlerde `WRONGFORM_CADDY_TLS_ISSUER=internal` ile Caddy'nin yerel CA'sını kullanabilirsiniz. Üretim varsayılanı `acme` değeridir. [Caddy TLS issuer seçenekleri](https://caddyserver.com/docs/caddyfile/directives/tls)

## Nginx

Doğrulanan hostname'i sunucu bloğuna ekleyin ve sertifikasını ters vekilde yönetin. Uygulamada özel host yönlendirmesini etkinleştirmek için `WRONGFORM_DOMAIN_TLS_PORT=3001` ayarlayın. İzin portunu yalnız iç ağda tutun. [Nginx proxy_set_header](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)

```nginx
server {
    listen 443 ssl;
    server_name anket.example.org;
    ssl_certificate /etc/nginx/certs/anket/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/anket/privkey.pem;

    location / {
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_pass http://app:3000;
    }
}
```

## Traefik

Dinamik yapılandırmada yalnız doğrulanan hostname'i yönlendirin ve sertifika çözümleyicisini Traefik'te tanımlayın. WrongForm'da `WRONGFORM_DOMAIN_TLS_PORT=3001` ile özel host yönlendirmesini etkinleştirin. [Traefik HTTP servis ayarları](https://doc.traefik.io/traefik/reference/routing-configuration/http/load-balancing/service/)

```yaml
http:
  routers:
    wrongform-anket:
      rule: "Host(`anket.example.org`)"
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
