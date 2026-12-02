# ADR 0307 — Kişiye özel bağlantı grupları

Durum: Kabul edildi

## Bağlam

Bir formun düzenleyicisi CSV veya JSON alıcı listesinden kişisel adresler hazırlayabilir. Bir toplu isteğin yeniden gönderilmesi aynı adresleri ve e-postaları çoğaltmamalıdır.

## Karar

İstek `recipients` veya `csv`, isteğe bağlı `opensAt`, `closesAt`, `maxSubmissions` ve `sendEmail` alır. CSV, `email` ve isteğe bağlı `name` başlığı ile RFC 4180 alıntılamasını kabul eder. Bir grupta en çok 200 benzersiz e-posta, teslimat istenirse en çok 20 e-posta bulunur. Doğrulama tüm gruba uygulanır ve oluşturma tek transaction'dır.

E-posta teslimi açıkça seçilirse kurulumun hazır e-posta kanalı gerekir. İlk transaction tamamlandıktan sonra bellek içindeki adresler teslim edilir. Sonuçta satır başına teslim durumu gösterilir. İdempotency makbuzu yalnız kimlikleri saklar. Tekrarlanan istekte adresler ve teslim çağrıları tekrarlanmaz. Başarısız teslimde ilk yanıtın adresi elle paylaşılabilir.

Tekil ve toplu bağlantılar kurulumda kaydedilen public origin'i kullanır. Kayıt yoksa sunucu yapılandırmasına döner.

## Sonuçlar

Toplu istekte satır hatası bağlantı bırakmaz. E-posta hatası tamamlanmış bağlantıyı geçersiz kılmaz. Token özeti dışında bağlantı sırrı saklanmaz.
