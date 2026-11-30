# 0074 — Admin SPA dağıtımı

Durum: Kabul edildi

## Bağlam

Yönetim uygulamasının derin bağlantıları Vite tarafından üretilen aynı HTML girişini açar. Import map yönetim oturumuna ve CSP nonce'una bağlıdır.

## Karar

HTTP uygulaması admin dağıtımındaki herkese açık dosyaları açılışta yükler. Statik dosya URL'leri doğrulanır ve içerik ETag ile yeniden doğrulanabilir. HTML gezinmesi, dağıtımın tek import map işaretini isteğin nonce'u ve yönetim oturumunun tenant kapsamıyla doldurur.

## Sonuçlar

Admin tarayıcısı doğrudan derin bağlantı açabilir. Anonim kullanıcı giriş shell'ini ortak modüllerle alır. Tenant'a bağlı HTML her gezinmede oluşturulur.
