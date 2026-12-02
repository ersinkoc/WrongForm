# ADR 0304 — Form bağlantılarının yönetimi

Durum: Kabul edildi

## Bağlam

Düzenleyici varsayılan adresi paylaşabilmeli ve sınırlı bağlantılar üretebilmelidir. Token bir bağlantıyı açan gizli bilgidir. Tekrarlanan isteğin yeni bağlantı oluşturması istenmez.

## Karar

Liste ve yazımlar formun çalışma alanında `links:manage` ister. Liste public adresi ve düzenleme ETag'ini taşır. Tokenlı adres ilk başarılı oluşturma yanıtında verilir. Oluşturma makbuzu yalnız bağlantı kimliğini kaydeder. Aynı idempotency anahtarı aynı kaydı döndürür ve token adresi tekrar verilmez.

Değişiklik ve iptal güncel ETag'i ister. Public bağlantı etkinleştirilir veya duraklatılır. Tokenlı bağlantı iptal edilince tekrar etkinleştirilemez. Olaylar form kimliği ve bağlantı türünü taşır.

## Sonuçlar

Bağlantı ve alıcı metadatası tenant kapsamındadır. Token'ın kendisi kalıcı kayda veya olay yüküne girmez. Duraklatma, iptal ve tekrar denemeleri ayrı durumlar olarak yönetilir.
