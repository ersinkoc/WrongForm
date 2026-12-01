# 0173 — Düzenleyicide form panosu

Durum: Kabul edildi

## Bağlam

Builder store alan alt ağaçlarını pano biçimine dönüştürüyor. Düzenleyici bu davranışı tarayıcının kopyalama ve yapıştırma olaylarına bağlayabilir.

## Karar

Tasarımda seçili alanlar, tarayıcı pano olayıyla WrongForm fragment'ı ve düz metin olarak kopyalanır. Metin seçimi, girişler ve dialoglar tarayıcının doğal pano davranışını kullanır.

Geçerli WrongForm fragment'ı etkin sayfanın sonuna tek taslak işlemiyle yapıştırılır. Yeni kökler seçilir. Var olan kapsam ve veri anahtarı düzenlemeleri builder store tarafından uygulanır.

## Sonuçlar

Pano akışı formdan forma kullanılabilir ve taslak geçmişinden geri alınır. Önizlemenin pano davranışı tarayıcıya aittir.
