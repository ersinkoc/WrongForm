# ADR 0425 — Tenant API istemcisi bağlantısı ve sayfalama

Durum: Kabul edildi

## Bağlam

Yönetim SDK'sı tarayıcı oturumu ile kullanılıyor. Sunucu ortamında göreli URL'yi ve API anahtarının başlığını her çağıran yeniden kuruyor.

## Karar

SDK'nın isteğe bağlı `baseUrl` değeri HTTP(S) kurulum adresini, `apiKey` değeri mevcut tenant bearer yetkisini taşır. API anahtarı yalnız tenant API isteğinde kullanılır, bu kipte tarayıcı çerezleri ve CSRF başlığı gönderilmez. Göreli aynı köken ve tarayıcı oturumu varsayılan kalır. Uzak dosya aktarımı mevcut imzalı bağlantı kuralını kullanır.

`paginate` mevcut cursor yanıtlarını kayıt başına üretir. Cursor değiştirilmeden izlenir. İptal ve HTTP hataları çağırana döner. Sunucu aynı cursor döngüsünü oluşturursa istemci tipli geçersiz yanıt hatası verir.

## Sonuçlar

SDK sunucu tarafında özel fetch sarmalayıcısı gerektirmeden form listeleyebilir ve tenant yetkileriyle yanıt yönetebilir. Gizli anahtar veya cursor uygulama log'una yazılmaz.
