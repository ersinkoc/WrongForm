# ADR 0778 — Dış onay bağlantısında tek görev kanıtı

Durum: Kabul edildi

## Bağlam

Dış onaycı bir görevi e-postadan açabilir. Güvenlik tarayıcısının sayfayı açması karar sayılmaz.

## Karar

- Dış onay görevinde bağlantı özeti ve son geçerlilik zamanı saklanır. Eylem, bağlı açık görevin doğrulanmış kanıtıyla sınırlıdır.
- GET yalnız başlık, yanıt numarası, karar seçenekleri, yorum kuralı ve kısa ömürlü POST kanıtı verir. Yanıt alanları ayrı açık seçim desteğine bağlıdır.
- POST aynı kaynak kökeni ve görev kapsamlı kanıtı denetler. Run göreve önce kilitlenir. Görev, akış girdisi ve denetim olayı birlikte kaydedilir.
- Yeniden kullanım, görev son tarihi ve iptal koşulu mevcut kanıtın geçerliliğini kapatır. E-posta dağıtımı ayrı görevde bağlanacaktır.

## Sonuçlar

Dış katılımcı yalnız davet edildiği göreve karar verebilir.
