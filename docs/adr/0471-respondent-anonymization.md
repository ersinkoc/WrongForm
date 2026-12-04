# ADR 0471 — Eşleşen yanıtları açık talep onayıyla anonimleştir

Durum: Kabul edildi

## Bağlam

Bir silme talebinin eşleşmeleri özgün yayın ve doğrulanmış adres üzerinden bulunur. Kayıtlı yanıtlar, ekler ve ilişkili iletişim kopyaları ayrı yaşam döngülerine sahiptir.

## Karar

Kuruluş kapsamındaki güncel `gdpr:manage` yetkisi kapsamı görür ve kayıtlı silme talebini açıkça işleme alır. İş başlangıçta ve yazımdan önce yetkiyi denetler. Yalnız aynı kuruluşun eşleşen yanıtlarında alan değerleri `null` yapılır. İletişim değerleri ve özetleri, şifreli alan değerleri, serbest not ile düzeltme metinleri ve düzenleme kanıtları kaldırılır. Paylaşılmayan kaynak oturumun kişisel kopyaları ve doğrulama kaydı temizlenir. Talebin şifreli adres kopyası kaldırılır.

Yanıta ait özel ekler kapatılıp depodan silinir. Kişisel dosya adları üstveriden kaldırılır. Tamamlanma, depodaki silme onayından sonra kaydedilir. Yeniden deneme işleme alınan kimlikleri kullanır. Önceden oluşturulmuş arşivlerin erişim süresini kendi çıktı politikası belirler. Eşzamanlı hazırlanmış bir çıktı, anonimleştirme başladıysa güncel veriden tekrar oluşturulur.

Önizleme yalnız eşleşme sayısını ve kapsam etiketini gösterir. Onay güncel kullanıcı oturumu ve bu etiketi gerektirir. Yanıt kimlikleri ve revizyonları iş için sabitlenir. İş başlamadan önce bir yanıt değişirse kapsam yeniden incelenir.

Veritabanı temizliği ve dosyaların erişime kapatılması tek işlemdir. Sıradaki dosyayı belirleyen işaretçi ancak özel kopyası ve varsa aktarım kopyası silinince ilerler. Başarısız bir depolama işi, tekrar onaylandığında sabit kapsamdan devam eder.

## Sonuçlar

Yanıtın istatistik satırı ve kişisel içerik taşımayan denetim izi kalır. Arama eşleşmesi ve eski düzenleme bağlantıları kapanır. Uygulama yalnız açıkça onaylanan talep kapsamına uygulanır.
