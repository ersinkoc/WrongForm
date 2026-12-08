# ADR 0953 — Yerel KMS sağlayıcısının Docker dağıtımı

Durum: Kabul edildi

## Bağlam

Standart üretim imajı çekirdek eklentilerini sabit bir kurulum listesiyle getirir. Yerel KMS sağlayıcısının bu dağıtımda da yüklenebilmesi gerekir.

## Karar

Üretim paketi `kms-local` eklentisinin aynı çalışma alanı sürümünü içerir. Çekirdek eklenti ve kurulum kilidi listelerine izin gerektirmeyen kayıt eklenir. Kurulumun mevcut `master:vN` anahtar yolu kullanılmaya devam eder.

## Sonuçlar

Standart kurulum, sonraki anahtar sağlayıcısı yapılandırmaları için yerel eklentiyi hazır bulur. Yeni bir ağ uç noktası veya kurulum sırrı gerekmez.
