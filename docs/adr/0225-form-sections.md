# 0225 — Form bölümleri

Durum: Kabul edildi

## Bağlam

Uzun formlarda ilişkili alanların tuval ve önizlemede aynı bölüm altında toplanması gerekir.

## Karar

- Bölüm palet katkısı şemaya `kind: section` ve sıralı çocuk kimlikleriyle eklenir. Bölümün kendi yanıtı veya veri anahtarı yoktur.
- Palete tıklanarak eklenen alan seçili bölüme veya seçili alanın doğrudan bölümüne gider. Yeni bölüm sayfada açılır. Bir hedefe sürükleme mevcut yerleşim işlemini kullanır.
- Başlık, açıklama, isteğe bağlı çerçeve ve açılır görünüm ortak renderer'da çalışır. Tasarım tüm çocukları gösterir. Doldurma sırasında açılır bölüm varsayılan olarak açıktır ve çocuk alan hataları düzeltilene kadar görünür kalır.
- Bölümü çoğaltma, silme ve geri alma mevcut alt ağaç işlemlerini kullanır. Dar ekranda bölüm içeriği sayfa genişliğine sığar.

## Sonuçlar

Bölüm görünümü alanların kayıt yolunu veya motor doğrulamasını değiştirmez. Sürükleyerek ebeveyn değiştirme ayrı tuval görevinde tamamlanır.

Vite ortak `react-dom` girişini başlangıçta optimize eder. Dinamik alan bileşeni sonradan bağlandığında düzenleyicinin yeniden yüklenmesi önlenir. [Vite bağımlılık seçenekleri](https://vite.dev/config/dep-optimization-options#optimizedeps-include)
