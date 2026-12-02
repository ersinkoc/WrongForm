# ADR 0254 — Çekirdek alan ayarlarının tamamı inspector'da

Durum: Kabul edildi

## Bağlam

Katalogdan otomatik form üretiliyor. Puan ölçeğinin uç metinleri ve çizim artalanı için şema kontrol türünü açıklamadığında ayarlar erişilemez kalıyor.

## Karar

Puan ölçeği uç metinlerini yerelleştirilmiş metin olarak işaretle. Çeviri paneli katalogdaki her yerelleştirilmiş prop için hedef dilin tek şema yolunu güncellesin. Kullanıcı tek dilin metnini temizlediğinde diğer dilleri koru. Çizim artalanı için dosya referansı kontrolü opak kimliği, adı, MIME türünü ve bayt boyutunu birlikte düzenlesin. Referansı temizleme bütün değeri kaldırır. Dosya metadatası mevcut Vld şemasıyla denetlenir.

## Sonuçlar

Gerçek sunucu kataloğunda her çekirdek props anahtarı tanımlı bir inspector kontrolüne karşılık gelir. Çizim artalanının özel dosya seçicisi ve dosya kimliğinin yetkilendirilmiş çözümü P3-T05'te gelir.
