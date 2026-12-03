# ADR 0467 — Dışa aktarma eklentisini temiz kurulumda doğrula

Durum: Kabul edildi

## Bağlam

Temiz Docker kurulumunda kilitli `exports-core` eklentisi kuruluyor. Dağıtım provasındaki beklenen eklenti listesi bu paketi içermediği için tarayıcı senaryosu başlamadan duruyor.

## Karar

Dağıtım provası `exports-core` için kurulu durumunu ve boş onaylı izin listesini denetler. Her iki tarayıcı kurulum kipi bu denetimden geçer.

## Sonuçlar

Kilitli dışa aktarma eklentisi de temiz kurulum sözleşmesinin doğrulanan parçasıdır. Eklenti izinleri için mevcut açık beklenti korunur.
