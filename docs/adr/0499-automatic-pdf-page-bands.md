# ADR 0499 — Otomatik PDF'de sayfa üstbilgisi ve altbilgisi

Durum: Kabul edildi

## Bağlam

Chromium gerçek sayfa sayısını yazdırma sırasında bilir. Tanımlanan üstbilgi ve altbilgi, belge gövdesinden ayrı şablonlarda tekrarlanmalıdır.

## Karar

Yayındaki yapılandırılmış `header` ve `footer` yanıt dilinde çözülür. `$form.title` ve `$submission.number` yalnız modeldeki alanlardan gelir. `$page` ve `$pages` Chromium sayaç öğelerine çevrilir. Diğer yer tutucular düz metin olarak kalır. React tüm metni kaçışlar.

Her şablon tek satır kullanır. Uzun metin kullanılabilir genişlikte kısaltılır. Şablon varsa karşılık gelen üst veya alt kenar en az 10 mm olur. Yatay boşluklar baskı yönüne göre mantıksal kenarlara eşlenir. Boş şablon için sayfa bandı üretilmez.

## Sonuçlar

Sayfa sayaçları belge bölümleri yerine gerçek A4 sayfalarını izler. Varsayılan marka ve doğrulama QR'ı P4-T04 alt görevlerinde tamamlanır.
