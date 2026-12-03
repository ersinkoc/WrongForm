# ADR 0380 — Yanıt filtresi ve görünüm denetimleri

Durum: Kabul edildi

## Bağlam

Kullanıcılar aynı yanıt aramasını birden çok toplantı veya ekip için yeniden kullanır. Filtre düzenleyicisi yayın alanlarının tiplerini kullanmalıdır.

## Karar

Yanıtlar ekranı alan tipine göre operatör ve değer girdisi sunar. Koşullar tümü veya herhangi biri düzeniyle uygulanabilir. Seçilen görünüm filtreyi ve kolon ayarlarını ekrana getirir. Bir görünümün düzenlenmesi seçildiğinde okunan revizyonla gönderilir. Sunucu revizyon çakışması döndürürse görünüm yeniden açılabilir.

Kullanıcı varsayılan çalışma alanında kişisel görünüm kaydeder. Paylaşım seçeneği formun çalışma alanında yanıt düzenleme yetkisi gerektirir. SDK ve sunucu görünüm doğrulamasını ortak paket üzerinden yapar.

## Sonuçlar

Dolgu yanıtların bağlı olduğu form görünümü yerinde düzenlenebilir. Yetki ve revizyon sınırları görünüm seçimine uygulanır.
