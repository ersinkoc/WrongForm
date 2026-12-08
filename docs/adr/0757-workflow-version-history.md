# ADR 0757 — Akış sürüm geçmişi

Durum: Kabul edildi

## Bağlam

Tasarımcı taslağı düzenleyip değişmez yayın oluşturabiliyor. Yöneticinin çalıştırmaların kullandığı eski grafiği editörden incelemesi gerekiyor.

## Karar

Akış rotaları kuruluş, form ve akış kapsamındaki yayınları `workflows:manage` ile listeler. Yayın tarihini ve sürüm numarasını yeniden eskiye sayfalar. Ayrıntı rotası o sürümün kayıtlı tanımını döndürür. Tasarımcı salt okunur grafiği ayrı bir diyalogda açar.

## Sonuçlar

Yönetici geçmişi incelerken yerel taslak düzenlemelerine devam edebilir. Geçmiş rotaları akış kayıtları üzerinde yazma yapmaz.
