# 0139 — Form düzenleme geçmişinin saklanması

Durum: Önerildi

## Bağlam

Yayınlanan form sürümleri şemanın değişmez anlık görüntülerini saklar. Düzenleme geçmişi ise bağlı istemcilerin revizyonlarını eşitlemek ve eski taslaklara ait işlemleri dönüştürmek için kullanılır.

## Karar

- Yapılandırmayla açılan günlük worker, bir formun en son yayın revizyonuyla kapsanmış, 30 günden eski ve son 1.000 revizyonun dışında kalan `form_ops` kayıtlarını silebilir.
- Silme yalnız geçmişin başından başlayarak ilerler. Bir işlem grubunun tamamı yaş ve revizyon koşullarını sağladığında grup bütünüyle silinir. Worker form satırını aynı tenant kapsamında kilitler.
- Yayın anlık görüntüleri, güncel taslak ve `form_transactions` makbuzları korunur. Makbuzlar uygulanan işlem içeriğini taşıyabildiğinden bu iş kişisel veri silme amacı taşımaz.
- Bir istemci artık mevcut olmayan geçmişi isterse `409 conflict.resync_required` alır ve güncel taslağı yeniden çeker.

## Sonuçlar

Etkinleştirilen kurulumlarda eski düzenlemelerin tek tek geçmişi geri getirilemez. Yayın sürümleri okunabilir ve aynı işlem kimliğiyle yapılan tekrarlar ilk makbuzu almaya devam eder.
