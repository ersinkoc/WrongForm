# ADR 0483 — Otomatik PDF üretim kuyruğu

Durum: Kabul edildi

## Bağlam

Yanıttan PDF üretimi HTTP isteğinden daha uzun sürebilir. Başarı, özel depodaki belgenin yayınlandığı işlemle görünür olmalıdır.

## Karar

Üretim isteği bir işi ve kuyruk olayını aynı işlemde kaydeder. İşte belge kimliği, dosya kimliği, kaynak revizyon, şablon sürümü ve isteyen kimlik sabitlenir. İstek bir idempotency anahtarıyla tekrarlanabilir. İş başlangıcında ve yayım sırasında güncel kimlik ve çalışma alanı izinleri denetlenir.

Şablon seçimi açık istek, kaynak yayının varsayılanı ve formun otomatik şablonu sırasını izler. Otomatik şablon ilk kullanımda formdan türetilen kimlikle ve form dilindeki adıyla kurulur. Dosya adı form slug'ı ve yanıt numarasını taşır. İlk işleyici otomatik PDF'yi destekler. Başarılı PDF kaydı ile `ready` aynı işlemde yazılır. Geçici hatalar tekrar denenir ve kuyruk tükenince `failed` olur.

## Sonuçlar

İstemci, beklemeden aldığı kimlikle kendi işini izler ve hazır belgeyi özel indirme ucundan alır. Bekleyen işlerin çıktısı kaynak yanıtın değişikliğini veya arındırılmasını atlayamaz.
