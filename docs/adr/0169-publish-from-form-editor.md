# 0169 — Düzenleyiciden yayımlama

Durum: Kabul edildi

## Bağlam

Yayın API'si kayıtlı taslağın değişmez sürümünü oluşturur. Düzenleyici, yetkili kullanıcıya aynı çalışma alanında yayın eylemi sunabilir.

## Karar

Çalışma alanında `forms:publish` izni olan kullanıcı Radix yayın dialogunu açabilir. Bekleyen taslak işlemleri kaydedilene kadar yayın isteği gönderilmez. İsteğe son kayıtlı revizyon, isteğe bağlı not ve yayın denemesine ait idempotency anahtarı eklenir.

Yayın hataları ilgili alanla birlikte gösterilir. Eşzamanlı taslak değişikliğinde güncel revizyon için tekrar yayın yapılabilir. Geçici hatada aynı içerik ve revizyonla yapılan tekrar aynı anahtarı kullanır.

## Sonuçlar

Başarılı yanıt yeni sürüm numarasını gösterir ve dialog açıksa klavye odağını bu bildirime taşır. Paylaşım yetkisi varsa Tab paylaşım bağlantısına ilerler. Escape dialogu kapatır ve odağı yayın düğmesine döndürür.
