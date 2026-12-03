# ADR 0471 — Eşleşen yanıtları açık talep onayıyla anonimleştir

Durum: Önerildi

## Bağlam

Bir silme talebinin eşleşmeleri özgün yayın ve doğrulanmış adres üzerinden bulunur. Kayıtlı yanıtlar, ekler ve ilişkili iletişim kopyaları ayrı yaşam döngülerine sahiptir.

## Karar

Kuruluş kapsamındaki güncel `gdpr:manage` yetkisi kapsamı görür ve kayıtlı silme talebini açıkça işleme alır. İş başlangıçta ve yazımdan önce yetkiyi denetler. Yalnız aynı kuruluşun eşleşen yanıtlarında alan değerleri `null` yapılır. İletişim değerleri ve özetleri, şifreli alan değerleri, serbest not ile düzeltme metinleri ve düzenleme kanıtları kaldırılır. Paylaşılmayan kaynak oturumun kişisel kopyaları ve doğrulama kaydı temizlenir. Talebin şifreli adres kopyası kaldırılır.

Yanıta ait özel ekler kapatılıp depodan silinir. Kişisel dosya adları üstveriden kaldırılır. Tamamlanma, depodaki silme onayından sonra kaydedilir. Yeniden deneme işleme alınan kimlikleri kullanır. Önceden oluşturulmuş arşivlerin erişim süresini kendi çıktı politikası belirler.

## Sonuçlar

Yanıtın istatistik satırı ve kişisel içerik taşımayan denetim izi kalır. Arama eşleşmesi ve eski düzenleme bağlantıları kapanır. Kalıcı işlemler için insan kararı beklenir.
