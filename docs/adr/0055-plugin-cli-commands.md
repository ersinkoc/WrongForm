# 0055 — Eklenti CLI komutları ve geliştirme izleyicisi

Durum: Kabul edildi

## Bağlam

Faz 1 eklenti yazarı için iskelet, paketleme, geliştirme ve denetim komutları tanımlar.

## Karar

Komutları `@oxog/cli` ile doğrula ve dağıtılabilir `wrongform-plugin` binary'si sun. Dört şablon SDK ile kurulabilir kaynak bırakır. `dev` kaynak değişikliklerini birleştirir ve her build'i ayrı Node sürecinde seri çalıştırır. Üretim dizinleri ve geçici derleme dizinleri izleme kapsamı dışındadır. Bu dizinlerin kaldırılması izleyicinin kaynak dosyaları izlemeye devam etmesini engellemez. `check` isteğe bağlı JSON fixture verisini kullanır.

## Sonuçlar

Geliştirme sırasında eklenti modül önbelleği süreçler arasında taşınmaz. Aynı CLI paketleme ve conformance sınırlarını kullanır. Kök `plugin:new` komutu SDK'nın yerel workspace sürümünü seçer.
