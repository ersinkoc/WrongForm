# ADR 0694 — Model planında ölçü işlemi ve takvim filtresi

Durum: Kabul edildi

## Bağlam

Yerel ölçümde model bütün istatistik vakalarında beklenen ölçüyü kaçırdı. İşlemi önce seçen örnekler ölçüyü düzeltti. Model aynı gönderim dönemini iki ayrı filtreyle bildirdiğinde doğrulama sorguyu reddetti.

## Karar

Model planı ölçüyü `aggregate` alanında, takvim dönemini açık bir `calendar` alanında bildirir. Takvim dönemi varsa modelin filtre şeması `createdAt` alanını içermez. Gönderim sayısı tüm satırları sayar. Alanı dolu yanıtların sayısı ayrı filtre ile ifade edilir.

## Sonuçlar

Model seçimi çalıştırılmadan önce mevcut sorgu sözleşmesine dönüştürülür. Yetki, yayın kapsamı, küçük grup gizliliği ve çakışan tarih doğrulaması aynı sorgu yolunda uygulanır.
