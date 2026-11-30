# 0111 — Dış erişim adresinin ilk kurulumda kaydedilmesi

Durum: Kabul edildi

## Bağlam

Sihirbaz tarayıcıdan dış erişim adresi alır. API ve worker ayrı süreçler olabilir ve Compose uygulaması dağıtım dosyasını salt okunur kullanır.

## Karar

- HTTP(S) origin'ini Postgres'te global tek satıra, ilk yönetici ve denetim kaydıyla aynı transaction'da yaz.
- Giriş ve davet bağlantılarının üretildiği transaction'da adresi oku. Kayıt yoksa dağıtımın `publicUrl` ayarını kullan.
- Uygulama rolüne davet teslimi için yalnız public URL sütununu okuma izni ver. Ayar yazımı platform kurulumu kapsamındadır.
- HTTP dinleyicisi, TLS ve güvenilen proxy ayarları dağıtımda yönetilir. Sihirbazdaki adresi mevcut tarayıcı gezinmesine uygulama.

## Sonuçlar

Ayrı worker kaydı ilk bağlantı üretiminde görür. CLI ve önceki HTTP istemcileri dağıtım adresini kullanabilir. SMTP ayarı P1-T24 kapsamındadır.
