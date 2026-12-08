# ADR 0969 — Kubernetes ölçekleme ve kesinti bütçeleri

Durum: Kabul edildi

## Bağlam

API'nin CPU kullanımı ile iş kuyruğunun yükü farklı hızlarda değişir. Kubernetes, iş yüklerini ayrı ayrı ölçekleyebilmeli ve gönüllü pod tahliyelerini sınırlandırabilmelidir.

## Karar

API ve worker için isteğe bağlı `autoscaling/v2` HPA tanımlanır. CPU hedefi temel ölçümdür. Worker, kurulumun Kubernetes dış metrik bağdaştırıcısının sunduğu toplam hazır iş sayısını poda düşen ortalama hedef olarak ayrıca kullanabilir. HPA etkinken Deployment sabit replika sayısı yazmaz. Kesinti bütçeleri iş yükü seçicilerini paylaşır ve ayrı ayrı ayarlanır.

## Sonuçlar

Metrik altyapısı kurulum sahibinin yönetimindedir. HPA kullanılmadığında sabit replika sayıları korunur. API varsayılan olarak bir hazır podu gönüllü tahliyeden korur.
