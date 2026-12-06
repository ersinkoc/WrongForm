# ADR 0530 — Belge şablonlarını geri alınabilir biçimde arşivle

Durum: Kabul edildi

## Bağlam

Yönetici kullanılmayan tasarımları seçim listesinden çıkarabilmeli. Kaydedilmiş belgeler ve atanmış formlar sürümlerini kullanır.

## Karar

Belge şablonunun DELETE işlemi güncel ETag ile arşiv zamanı yazar. Arşivlenen şablon aktif katalogdan çıkar, arşiv listesinde ve kimliğiyle okunabilir. Geri alma işlemi de güncel ETag ister. Durum değişikliklerinde sürüm geçmişinden ayrı bir sıra numarası artar. Tasarımcı mevcut seçimi arşivler ve ayrı bir panelde arşivdekileri geri açar.

## Sonuçlar

Şablon sürümleri ve mevcut belge/form referansları korunur. Arşivdeki şablonda yeni sürüm yayımlamak için önce geri almak gerekir.
